"""LOCAL PATCH: market value of a copied item, for the overlay's "Valeur marché" button.

The item is translated with the game's own text table (no AI), turned into a trade2
search (uniques by name; other items by category + their explicit mods at 85% of
the rolled values), then priced with the existing rate-limited ``price_check``.
Prices are the cheapest *asking* prices on the official trade site, not sales.
"""

from __future__ import annotations

import math
import re
from typing import Any

from app.item_parser import SECTION_SEP, parse_poe2_items
from app.item_translate import is_english_item, strip_advanced_headers, translate_item_offline
from app.tools.trade import build_trade_query, load_trade_data
from app.tools.trade_price import price_check

VALUE_FACTOR = 0.85  # a listing counts as comparable from 85% of each rolled value
MAX_MODS = 6
_RANGE_RE = re.compile(r"\(\s*-?\d+(?:\.\d+)?\s*-\s*-?\d+(?:\.\d+)?\s*\)")
_NUM_RE = re.compile(r"-?\d+(?:\.\d+)?")
_TAG_RE = re.compile(r"\((implicit|rune|enchant|crafted|fractured)\)\s*$", re.IGNORECASE)
_NOT_MODS = ("Corrupted", "Mirrored", "Unidentified", "Note:", "Sockets:", "Item Level:", "Requires", "Quality")
CURRENCY_FR = {
    "exalted": "Orbe exalté",
    "divine": "Orbe divin",
    "chaos": "Orbe du chaos",
    "regal": "Orbe régal",
    "alch": "Orbe d'alchimie",
    "aug": "Orbe d'augmentation",
    "transmute": "Orbe de transmutation",
    "vaal": "Orbe vaal",
    "annul": "Orbe d'annulation",
    "mirror": "Miroir de Kalandra",
}


def _clean(line: str) -> str:
    return _RANGE_RE.sub("", line).strip()


def explicit_mod_lines(english_text: str) -> list[str]:
    """Mod lines of the last section that holds mods (the explicit block of a Ctrl+C copy)."""
    sections = [s.strip() for s in english_text.replace("\r\n", "\n").split(SECTION_SEP) if s.strip()]
    for section in reversed(sections[1:]):  # section 0 is the header
        lines = [ln.strip() for ln in section.split("\n") if ln.strip()]
        if not lines or all(ln.startswith(_NOT_MODS) or ":" in ln for ln in lines):
            continue
        mods = [
            _clean(ln)
            for ln in lines
            if not _TAG_RE.search(ln) and not ln.startswith(_NOT_MODS) and not ln.endswith(":")
        ]
        if mods:
            return mods[:MAX_MODS]
    return []


def stat_filters(mod_lines: list[str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for line in mod_lines:
        entry: dict[str, Any] = {"text": line}
        m = _NUM_RE.search(line)
        if m:
            value = float(m.group(0))
            if value > 0:
                entry["min"] = max(1, math.floor(value * VALUE_FACTOR))
        out.append(entry)
    return out


def sell_verdict(result: dict[str, Any]) -> dict[str, str]:
    """A plain-French reading of the price: worth listing, small value, or vendor it."""
    price = result.get("price") or {}
    total = int(result.get("total") or 0)
    if result.get("error"):
        return {"level": "unknown", "label": "Prix indisponible", "detail": result.get("message") or str(result["error"])}
    if not price:
        return {
            "level": "unknown",
            "label": "Aucune annonce comparable",
            "detail": "Soit l'objet est rare (et peut valoir cher), soit personne ne le vend. Ouvre la recherche pour vérifier.",
        }
    cur, median = price.get("currency"), float(price.get("median") or 0)
    few = int(price.get("listings") or 0) < 3 or total < 3
    if cur in ("divine", "mirror"):
        level, label = "high", "À vendre : belle valeur"
    elif cur == "chaos" and median >= 1:  # LOCAL PATCH: sale queue - chaos is worth more than an exalted
        level, label = "sell", "À mettre en vente"
    elif cur == "exalted" and median >= 10:
        level, label = "sell", "À mettre en vente"
    elif cur == "exalted" and median >= 1:
        level, label = "low", "Petite valeur"
    elif cur == "exalted":
        level, label = "none", "Sans valeur : marchand ou recyclage"
    else:
        level, label = "unknown", "À vérifier sur le site"
    detail = "Prix demandés, pas des ventes conclues."
    if few:
        detail = "Peu d'annonces comparables : prix incertain. " + detail
    return {"level": level, "label": label, "detail": detail}


def _french_error(result: dict[str, Any]) -> dict[str, Any]:
    """LOCAL PATCH: categories - the trade site's English errors, said in French (keys unchanged)."""
    err = result.get("error")
    if err == "unresolved_filters":
        result["message"] = (
            "Le site de trade ne reconna\u00eet pas : " + "; ".join(result.get("unresolved") or [])
            + ". Ouvre la recherche pour v\u00e9rifier."
        )
    elif err == "rate_limited":
        wait = result.get("retry_after_seconds")
        result["message"] = f"Limite du site de trade atteinte : r\u00e9essaie dans {wait} s." if wait else (
            "Limite du site de trade atteinte : r\u00e9essaie dans un instant.")
    elif err and not str(result.get("message") or "").strip():
        result["message"] = f"Prix indisponible ({err})."
    return result


async def price_item(raw_text: str, status: str = "securable") -> dict[str, Any]:
    source = strip_advanced_headers(raw_text)
    dropped_lines: list[str] = []
    if is_english_item(source):
        english = source
    else:
        tr = translate_item_offline(raw_text)
        if not tr.get("ok"):
            return {
                "error": "untranslated",
                "message": "Objet non traduit par la table du jeu : " + str(tr.get("error")),
                "unknown_lines": tr.get("unknown") or [],
            }
        english = tr["text"]
        dropped_lines = tr.get("dropped") or []  # LOCAL PATCH: unknown lines
    items = parse_poe2_items(english)
    if not items:
        return {"error": "not_an_item", "message": "Ce texte n'est pas un objet PoE 2 copié avec Ctrl+C."}
    item = items[0]
    rarity = str(item.get("rarity") or "").lower()
    spec: dict[str, Any] = {"status": status}
    if rarity == "unique":
        mode = "unique"
        spec.update(item_name=item.get("name"), base_type=item.get("base_type"))
    else:
        mode = "mods"
        spec.update(
            category=item.get("item_class"),
            rarity="nonunique",
            stats=stat_filters(explicit_mod_lines(english)),
        )
    if mode == "mods" and not spec["stats"]:
        return {
            "error": "no_mods",
            "message": "Aucun modificateur lisible (objet non identifié ?) : identifie-le puis refais Ctrl+C.",
            "verdict": {"level": "unknown", "label": "Prix impossible à estimer", "detail": ""},
        }
    try:
        data = await load_trade_data()
    except Exception as exc:
        return {"error": "trade_data", "message": f"Site de trade injoignable : {exc}"}
    dropped: list[str] = []
    # LOCAL PATCH: categories - an item class the trade site names differently: search the
    # item's base type instead, which also pins the category
    link = build_trade_query(spec, data)
    unresolved = link.get("unresolved", [])
    if spec.get("category") and any(u.startswith("category:") for u in unresolved):
        spec.pop("category")
        if item.get("base_type"):
            spec["base_type"] = item["base_type"]
            link = build_trade_query(spec, data)
            if any(u.startswith("base_type:") for u in link.get("unresolved", [])):
                spec.pop("base_type")
                link = build_trade_query(spec, data)
    if spec.get("stats"):
        bad = {u.split("stat: ", 1)[1] for u in link.get("unresolved", []) if u.startswith("stat: ")}
        if bad:
            dropped = sorted(bad)
            spec["stats"] = [s for s in spec["stats"] if s["text"] not in bad]
    result = _french_error(await price_check(spec, data=data))
    price = result.get("price") or {}
    if price.get("currency"):
        price["currency_fr"] = CURRENCY_FR.get(price["currency"], price["currency"])
    return {
        **result,
        "mode": mode,
        "item_name": item.get("name"),
        "base_type": item.get("base_type"),
        "used_mods": [s["text"] for s in spec.get("stats") or []],
        "dropped_mods": dropped,
        "dropped_lines": dropped_lines,
        "value_factor": VALUE_FACTOR,
        "verdict": sell_verdict(result),
    }
