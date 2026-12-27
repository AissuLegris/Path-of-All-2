"""LOCAL PATCH: crafting assistant - families, game rules in the simulation, costs."""

from app import craft


def mod(i, typ, group, level, line):
    return {"id": i, "type": typ, "group": group, "level": level, "lines": [line]}


POOL = {"base": "Gold Ring", "item_level": 82, "mods": [
    mod("Life1", "Prefix", "Life", 1, "+(10-19) to maximum Life"),
    mod("Life2", "Prefix", "Life", 40, "+(40-49) to maximum Life"),
    mod("Mana1", "Prefix", "Mana", 1, "+(10-19) to maximum Mana"),
    mod("Fire1", "Suffix", "Fire", 1, "+(6-10)% to Fire Resistance"),
    mod("Cold1", "Suffix", "Cold", 1, "+(6-10)% to Cold Resistance"),
    mod("Str1", "Suffix", "Str", 1, "+(5-8) to Strength"),
]}


def test_families_group_tiers_best_first():
    fams = {f["key"]: f for f in craft.families(POOL["mods"])}
    life = fams["Prefix:Life"]
    assert [t["id"] for t in life["tiers"]] == ["Life2", "Life1"] and life["tiers"][0]["tier"] == 1


def test_simulated_items_follow_the_game_rules():
    fams = craft.families(POOL["mods"])
    pool = craft._Pool(fams)
    import random
    rng = random.Random(1)
    for _ in range(300):
        mods = []
        for _ in range(8):  # more adds than slots: limits must hold
            craft._add(rng, pool, mods, 3)
        groups = [m[1] for m in mods]
        assert len(groups) == len(set(groups))
        assert sum(m[0] == "Prefix" for m in mods) <= 3 and sum(m[0] == "Suffix" for m in mods) <= 3


def test_plan_gives_odds_and_costs_with_rates():
    wanted = [{"key": "Prefix:Life", "min_tier": 1}]
    rates = {"transmute": 0.01, "aug": 0.02, "regal": 0.5, "exalted": 1.0, "alch": 0.1, "chaos": 8.0}
    out = craft.plan(POOL, wanted, rates)
    by = {m["key"]: m for m in out["methods"]}
    # Every rare ends with both prefixes of this tiny pool: life is there, tier 1 half the time
    assert 0.35 < by["alchemy"]["p_success"] < 0.65
    assert by["alchemy"]["expected_cost_exalted"] is not None
    assert out["cheapest"] in by
    assert out["weights_estimated"] is True


def test_too_many_prefixes_is_refused():
    wanted = [{"key": "Prefix:Life"}, {"key": "Prefix:Mana"}, {"key": "Prefix:Life"}, {"key": "Prefix:Mana"}]
    assert "préfixes" in craft.plan(POOL, wanted, {})["error"]
