"""LOCAL PATCH: sale queue for the overlay's "Ventes" tab.

While "Mode vente" is on, every item copied in game with Ctrl+C is added here instead of
being compared; each one is then priced, one at a time, with the same rate-limited trade
lookup as the "Valeur marché" button (app.item_value.price_item). The mode is off at every
start, so the item comparison keeps working exactly as before unless the player turns it on.
Nothing is stored on disk: the queue lives as long as the local server.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import time
from typing import Any, Awaitable, Callable

from app.item_parser import SECTION_SEP, is_poe_item_text

logger = logging.getLogger(__name__)

MAX_ITEMS = 60
MAX_RATE_WAIT = 120.0  # seconds one item may wait on the trade site's rate limit before giving up
CURRENCY_RANK = {
    "mirror": 9,
    "divine": 8,
    "chaos": 7,
    "exalted": 6,
    "annul": 5,
    "vaal": 4,
    "regal": 4,
    "alch": 3,
    "aug": 2,
    "transmute": 1,
}
LEVEL_RANK = {"high": 4, "sell": 3, "low": 2, "unknown": 1, "none": 0}
_KEEP = (
    "error", "message", "summary", "url", "total", "mode", "item_name", "base_type",
    "used_mods", "dropped_mods", "price", "verdict",
)

Pricer = Callable[[str], Awaitable[dict[str, Any]]]
Publisher = Callable[[str, dict[str, Any]], Any]


def item_label(raw_text: str) -> dict[str, str]:
    """Name, base and rarity as written in the copy (any game language, nothing translated)."""
    header = raw_text.replace("\r\n", "\n").split(SECTION_SEP)[0]
    lines = [ln.strip() for ln in header.split("\n") if ln.strip()]
    labels = [ln.replace("：", ":") for ln in lines if ":" in ln or "：" in ln]
    names = [ln for ln in lines if ":" not in ln and "：" not in ln]
    rarity = labels[1].split(":", 1)[1].strip() if len(labels) > 1 else ""
    item_class = labels[0].split(":", 1)[1].strip() if labels else ""
    return {
        "name": names[0] if names else item_class or "Objet",
        "base": names[1] if len(names) > 1 else "",
        "rarity": rarity,
        "item_class": item_class,
    }


def sort_key(entry: dict[str, Any]) -> tuple:
    """Best sale first: verdict level, then currency, then typical price; unpriced items last."""
    result = entry.get("result") or {}
    level = (result.get("verdict") or {}).get("level")
    price = result.get("price") or {}
    priced = 1 if entry.get("status") == "done" else 0
    return (
        priced,
        LEVEL_RANK.get(level or "", 1),
        CURRENCY_RANK.get(price.get("currency") or "", 0),
        float(price.get("median") or 0),
    )


async def _default_pricer(raw_text: str) -> dict[str, Any]:
    from app.item_value import price_item

    return await price_item(raw_text)


class SellQueue:
    def __init__(self, publish: Publisher | None = None, pricer: Pricer | None = None) -> None:
        self._publish = publish
        self._pricer = pricer or _default_pricer
        self.enabled = False
        self._items: dict[str, dict[str, Any]] = {}
        self._todo: list[str] = []
        self._worker: asyncio.Task | None = None

    # ---- state ----
    def snapshot(self) -> dict[str, Any]:
        items = sorted(self._items.values(), key=sort_key, reverse=True)
        return {
            "enabled": self.enabled,
            "max_items": MAX_ITEMS,
            "pending": sum(1 for e in items if e["status"] in ("pending", "pricing", "waiting")),
            "items": [{k: v for k, v in e.items() if k != "raw_text"} for e in items],
        }

    def _emit(self) -> None:
        if self._publish:
            try:
                self._publish("sell_queue", self.snapshot())
            except Exception as exc:  # never let the UI channel break the queue
                logger.debug("sell_queue publish failed: %s", exc)

    def set_enabled(self, enabled: bool) -> dict[str, Any]:
        self.enabled = bool(enabled)
        self._emit()
        return self.snapshot()

    # ---- editing ----
    def add(self, raw_text: str) -> dict[str, Any]:
        text = (raw_text or "").strip()
        if not text or not is_poe_item_text(text):
            return {"ok": False, "reason": "not_an_item"}
        key = hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]
        if key in self._items:
            return {"ok": True, "created": False, "id": key}
        if len(self._items) >= MAX_ITEMS:
            return {"ok": False, "reason": "full", "max_items": MAX_ITEMS}
        self._items[key] = {
            "id": key,
            "raw_text": text,
            **item_label(text),
            "added_at": time.time(),
            "status": "pending",
            "note": "",
            "result": None,
        }
        self._todo.append(key)
        self._ensure_worker()
        self._emit()
        return {"ok": True, "created": True, "id": key}

    def remove(self, item_id: str) -> dict[str, Any]:
        self._items.pop(item_id, None)
        self._todo = [k for k in self._todo if k != item_id]
        self._emit()
        return self.snapshot()

    def clear(self) -> dict[str, Any]:
        self._items.clear()
        self._todo.clear()
        self._emit()
        return self.snapshot()

    def refresh(self) -> dict[str, Any]:
        """Price every item again (prices already looked up in the last 5 minutes come from the cache)."""
        for key, entry in self._items.items():
            entry["status"] = "pending"
            entry["note"] = ""
            if key not in self._todo:
                self._todo.append(key)
        self._ensure_worker()
        self._emit()
        return self.snapshot()

    # ---- pricing ----
    def _ensure_worker(self) -> None:
        if self._worker is not None and not self._worker.done():
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return  # no event loop (plain unit test): items stay pending
        self._worker = loop.create_task(self._run())

    async def _run(self) -> None:
        while self._todo:
            key = self._todo.pop(0)
            entry = self._items.get(key)
            if entry is None:
                continue
            await self._price_one(entry)

    async def _price_one(self, entry: dict[str, Any]) -> None:
        entry["status"] = "pricing"
        entry["note"] = ""
        self._emit()
        waited = 0.0
        while True:
            try:
                result = await self._pricer(entry["raw_text"])
            except Exception as exc:
                result = {"error": "request", "message": f"Estimation impossible : {exc}"}
            if result.get("error") != "rate_limited":
                break
            wait = float(result.get("retry_after_seconds") or 5) + 1
            if waited + wait > MAX_RATE_WAIT:
                break
            entry["status"] = "waiting"
            entry["note"] = f"Limite du site de trade : reprise dans {int(wait)} s"
            self._emit()
            await asyncio.sleep(wait)
            waited += wait
            if entry["id"] not in self._items:
                return  # removed or cleared while waiting
        if entry["id"] not in self._items:
            return
        entry["result"] = {k: result[k] for k in _KEEP if k in result}
        entry["status"] = "error" if result.get("error") else "done"
        entry["note"] = ""
        self._emit()


def _hub_publish(event_type: str, payload: dict[str, Any]) -> Any:
    from app.overlay_state import overlay_hub

    return overlay_hub.publish(event_type, payload)


sell_queue = SellQueue(publish=_hub_publish)
