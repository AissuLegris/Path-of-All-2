"""LOCAL PATCH: sale queue ("Ventes" tab) and its guard on the comparison flow."""

import asyncio

from fastapi.testclient import TestClient

from app.item_value import sell_verdict
from app.sell_queue import SellQueue, item_label

RING_FR = """Classe d'objet: Anneaux
Rareté: Rare
Boucle du Désespoir
Anneau en or
--------
Niveau d'objet: 60
--------
+59 à la Vie maximale
+29% à la Résistance au feu
"""

BELT_EN = """Item Class: Belts
Rarity: Rare
Loath Lock
Linen Belt
--------
Item Level: 62
--------
+151 to maximum Life
+22% to Fire Resistance
"""


def _price(level, currency, median):
    return {"price": {"currency": currency, "median": median, "min": median, "listings": 10},
            "total": 40, "verdict": {"level": level, "label": level, "detail": ""}, "url": "u"}


def test_item_label_reads_any_language():
    label = item_label(RING_FR)
    assert label["name"] == "Boucle du Désespoir"
    assert label["base"] == "Anneau en or"
    assert label["rarity"] == "Rare"


def test_queue_prices_and_sorts_best_sale_first():
    prices = {RING_FR.strip(): _price("low", "exalted", 2), BELT_EN.strip(): _price("high", "divine", 1)}

    async def pricer(text):
        return prices[text]

    async def scenario():
        q = SellQueue(pricer=pricer)
        assert q.add(RING_FR)["created"]
        assert q.add(BELT_EN)["created"]
        assert q.add(RING_FR)["created"] is False  # same copy twice: one entry
        await q._worker
        return q.snapshot()

    snap = asyncio.run(scenario())
    assert [e["name"] for e in snap["items"]] == ["Loath Lock", "Boucle du Désespoir"]
    assert all(e["status"] == "done" for e in snap["items"])
    assert snap["pending"] == 0
    assert "raw_text" not in snap["items"][0]


def test_queue_waits_on_rate_limit_then_prices(monkeypatch):
    calls = []

    async def pricer(text):
        calls.append(text)
        if len(calls) == 1:
            return {"error": "rate_limited", "retry_after_seconds": 0}
        return _price("sell", "exalted", 12)

    async def fast_sleep(_):
        return None

    monkeypatch.setattr("app.sell_queue.asyncio.sleep", fast_sleep)

    async def scenario():
        q = SellQueue(pricer=pricer)
        q.add(BELT_EN)
        await q._worker
        return q.snapshot()

    snap = asyncio.run(scenario())
    assert len(calls) == 2
    assert snap["items"][0]["status"] == "done"


def test_rejects_non_items_and_clears():
    q = SellQueue(pricer=None)
    assert q.add("hello world")["ok"] is False
    q.add(BELT_EN)  # no event loop: stays pending
    assert q.snapshot()["items"][0]["status"] == "pending"
    assert q.clear()["items"] == []


def test_chaos_prices_count_as_sales():
    assert sell_verdict({"price": {"currency": "chaos", "median": 2, "listings": 10}, "total": 50})["level"] == "sell"


def test_compare_endpoint_unchanged_when_sale_mode_off(monkeypatch):
    from app import main
    from app.sell_queue import sell_queue

    sell_queue.clear()
    sell_queue.set_enabled(False)
    client = TestClient(main.app)
    res = client.post("/api/overlay/compare-item", json={"raw_text": BELT_EN, "source": "clipboard"})
    assert "queued" not in res.json()
    assert sell_queue.snapshot()["items"] == []


def test_sale_mode_queues_clipboard_copies_but_not_hotkey(monkeypatch):
    from app import main
    from app.sell_queue import sell_queue

    sell_queue.clear()
    monkeypatch.setattr(sell_queue, "_ensure_worker", lambda: None)
    client = TestClient(main.app)
    assert client.post("/api/overlay/sell-queue/mode", json={"enabled": True}).json()["enabled"] is True
    try:
        res = client.post("/api/overlay/compare-item", json={"raw_text": BELT_EN, "source": "clipboard"})
        assert res.json()["queued"] is True
        assert len(sell_queue.snapshot()["items"]) == 1
        # The compare hotkey always compares, even in sale mode
        res = client.post("/api/overlay/compare-item", json={"raw_text": BELT_EN, "source": "hotkey"})
        assert "queued" not in res.json()
    finally:
        client.post("/api/overlay/sell-queue/mode", json={"enabled": False})
        sell_queue.clear()
    assert client.get("/api/overlay/sell-queue").json()["enabled"] is False
