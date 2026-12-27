"""LOCAL PATCH: best passive points - ranking of PoB2's answer."""

from app.best_nodes import gains, rank_nodes

BASE = {"CombinedDPS": 1000.0, "TotalEHP": 2000.0, "Life": 1000, "FireResist": 60, "ColdResist": 80}


def node(i, distance, dps, ehp, path=True, life=1000):
    stats = {**BASE, "CombinedDPS": dps, "TotalEHP": ehp, "Life": life}
    entry = {"id": str(i), "name": f"N{i}", "type": "Notable", "distance": distance, "lines": ["x"],
             "node_stats": stats}
    if path:
        entry["path_stats"] = stats
        entry["path"] = [{"id": str(i), "name": f"N{i}", "type": "Notable"}]
    return entry


def test_gains_read_dps_ehp_and_capped_resistances():
    g = gains(BASE, {**BASE, "CombinedDPS": 1100, "FireResist": 80, "ColdResist": 90}, "CombinedDPS")
    assert g["dps_pct"] == 10.0 and g["ehp_pct"] == 0.0
    assert g["resistances"] == {"fire": 15}  # cold was already capped


def test_nodes_are_ranked_per_point_spent():
    raw = {"dps_stat": "CombinedDPS", "base": BASE, "nodes": [
        node(1, 4, 1200, 2000),   # +20 % DPS for 4 points = 5 per point
        node(2, 1, 1080, 2000),   # +8 % DPS for 1 point
        node(3, 2, 1000, 2200),   # +10 % EHP for 2 points
        node(4, 1, 990, 2000),    # worse: never listed
    ]}
    ranked = rank_nodes(raw)
    assert [n["id"] for n in ranked["best"]] == ["2", "1", "3"]
    assert [n["id"] for n in ranked["damage"]] == ["2", "1"]
    assert [n["id"] for n in ranked["defence"]] == ["3"]


def test_a_path_not_calculated_is_flagged():
    ranked = rank_nodes({"dps_stat": "CombinedDPS", "base": BASE, "nodes": [node(5, 3, 1300, 2000, path=False)]})
    assert ranked["best"][0]["exact_path"] is False
