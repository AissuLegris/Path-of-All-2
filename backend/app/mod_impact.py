"""LOCAL PATCH: what each explicit line of a compared item gives the build, and which to reforge.

PoB2 (``pob_engine.mod_impact``) calculates the build with the item, and with each line removed.
A line's worth is how much better the item is with it (``item_upgrades.score``); the reforge
order is the reverse: the line that gives least is the first to change.
"""
from __future__ import annotations

from typing import Any

from app.best_nodes import gains
from app.item_compare import _POB_TO_PAPERDOLL

PAPERDOLL_TO_POB = {v: k for k, v in _POB_TO_PAPERDOLL.items()}
# Below this score a line brings nothing the build uses
_USELESS = 0.5


def weigh_lines(raw: dict[str, Any]) -> dict[str, Any]:
    dps_stat = raw.get("dps_stat") or "CombinedDPS"
    with_item = raw.get("with_item") or {}
    lines = []
    for entry in raw.get("lines") or []:
        if not isinstance(entry, dict):
            continue
        without = entry.get("without")
        if not isinstance(without, dict):
            lines.append({"line": entry.get("line") or "", "gain": None, "useless": None})
            continue
        gain = gains(without, with_item, dps_stat)  # what keeping the line gives over removing it
        lines.append({
            "line": entry.get("line") or "",
            "gain": gain,
            "useless": gain["score"] < _USELESS,
            **{k: True for k in ("crafted", "fractured", "desecrated", "unsupported") if entry.get(k)},
        })
    weighed = [x for x in lines if x["gain"] is not None]
    reforge = sorted(
        (x for x in weighed if not x.get("fractured")), key=lambda x: x["gain"]["score"]
    )
    return {
        "slot": _POB_TO_PAPERDOLL.get(raw.get("slot") or "", raw.get("slot")),
        "dps_stat": dps_stat,
        "item_gain": gains(raw.get("base") or {}, with_item, dps_stat),
        "lines": lines,
        # Least useful first; a fractured line cannot be changed
        "reforge_order": [x["line"] for x in reforge],
    }
