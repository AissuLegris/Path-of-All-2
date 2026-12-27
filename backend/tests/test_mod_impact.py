"""LOCAL PATCH: per-line worth of a compared item and the reforge order."""

from app.mod_impact import weigh_lines

BASE = {"CombinedDPS": 1000.0, "TotalEHP": 2000.0, "Life": 1000}
WITH = {"CombinedDPS": 1200.0, "TotalEHP": 2100.0, "Life": 1080}


def test_lines_are_weighed_and_the_useless_one_is_reforged_first():
    raw = {"dps_stat": "CombinedDPS", "slot": "Ring 1", "base": BASE, "with_item": WITH, "lines": [
        {"line": "+80 to maximum Life", "without": {**WITH, "Life": 1000, "TotalEHP": 1990}},
        {"line": "Adds 5 to 10 Physical Damage to Attacks", "without": {**WITH, "CombinedDPS": 1050}},
        {"line": "10% increased Rarity of Items found", "without": dict(WITH)},
        {"line": "+20% to Fire Resistance", "fractured": True, "without": dict(WITH)},
    ]}
    out = weigh_lines(raw)
    assert out["slot"] == "leftRing"
    assert out["item_gain"]["dps_pct"] == 20.0
    useless = {x["line"]: x["useless"] for x in out["lines"]}
    assert useless["10% increased Rarity of Items found"] is True
    assert useless["Adds 5 to 10 Physical Damage to Attacks"] is False
    assert out["reforge_order"][0] == "10% increased Rarity of Items found"
    assert "+20% to Fire Resistance" not in out["reforge_order"]  # fractured: cannot change
    assert out["reforge_order"][-1] == "Adds 5 to 10 Physical Damage to Attacks"
