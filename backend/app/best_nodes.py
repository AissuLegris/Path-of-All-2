"""LOCAL PATCH: best passive points for a PoB2 build.

PoB2 (``pob_engine.best_nodes``) adds each reachable node, then the whole path to the best ones, and
returns its stats; this module turns that into gains a player can read and ranks them per point
spent. Every number comes from PoB2; the only judgement is ``item_upgrades.score``, the same
weighing of damage, survival and missing resistances as the item upgrades.
"""
from __future__ import annotations

from typing import Any

from app.item_upgrades import RESIST_CAP, score

_RES_KEYS = (("FireResist", "fire"), ("ColdResist", "cold"), ("LightningResist", "lightning"), ("ChaosResist", "chaos"))
_KEPT = 15


def _num(stats: dict[str, Any] | None, key: str) -> float:
    try:
        return float((stats or {}).get(key) or 0)
    except (TypeError, ValueError):
        return 0.0


def _pct(after: float, before: float) -> float | None:
    return round((after / before - 1) * 100, 2) if before > 0 else None


def gains(base: dict[str, Any], stats: dict[str, Any], dps_stat: str) -> dict[str, Any]:
    """What ``stats`` gives over ``base``: DPS and effective HP in %, life, ES and capped resistances."""
    out: dict[str, Any] = {
        "dps_pct": _pct(_num(stats, dps_stat), _num(base, dps_stat)),
        "ehp_pct": _pct(_num(stats, "TotalEHP"), _num(base, "TotalEHP")),
        "life": round(_num(stats, "Life") - _num(base, "Life")),
        "energy_shield": round(_num(stats, "EnergyShield") - _num(base, "EnergyShield")),
        "score": round(score(base, stats, dps_stat), 2),
    }
    res = {}
    for key, name in _RES_KEYS:
        delta = min(_num(stats, key), RESIST_CAP) - min(_num(base, key), RESIST_CAP)
        if abs(delta) >= 0.5:
            res[name] = round(delta)
    if res:
        out["resistances"] = res
    return out


def rank_nodes(raw: dict[str, Any], kept: int = _KEPT) -> dict[str, Any]:
    """Rank PoB2's answer: best score per point first, plus the best for damage and for defence alone."""
    base = raw.get("base") or {}
    dps_stat = raw.get("dps_stat") or "CombinedDPS"
    entries = []
    for node in raw.get("nodes") or []:
        if not isinstance(node, dict):
            continue
        distance = max(1, int(node.get("distance") or 1))
        node_gain = gains(base, node.get("node_stats") or {}, dps_stat)
        path_stats = node.get("path_stats")
        path_gain = gains(base, path_stats, dps_stat) if isinstance(path_stats, dict) else None
        main = path_gain or node_gain
        entries.append({
            "id": str(node.get("id") or ""),
            "name": node.get("name") or "",
            "type": node.get("type") or "",
            "distance": distance,
            "lines": [str(x) for x in node.get("lines") or []][:8],
            "path": node.get("path") or [],
            "node_gain": node_gain,
            "path_gain": path_gain,
            # A path that was not calculated (budget) only counts its target node
            "per_point": round((main["score"] or 0) / distance, 2),
            "exact_path": path_gain is not None,
        })

    def top(key, value) -> list[dict[str, Any]]:
        usable = [e for e in entries if value(e) is not None and value(e) > 0]
        return sorted(usable, key=value, reverse=True)[:kept]

    return {
        "dps_stat": dps_stat,
        "base": {k: base.get(k) for k in (dps_stat, "TotalEHP", "Life", "EnergyShield") if k in base},
        "best": top("per_point", lambda e: e["per_point"]),
        "damage": top("dps", lambda e: ((e["path_gain"] or e["node_gain"])["dps_pct"] or 0) / e["distance"]),
        "defence": top("ehp", lambda e: ((e["path_gain"] or e["node_gain"])["ehp_pct"] or 0) / e["distance"]),
        "tested": raw.get("tested"),
        "truncated": bool(raw.get("truncated")),
    }
