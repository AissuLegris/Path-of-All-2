"""LOCAL PATCH tests: explicit mods picked from a Ctrl+C copy and the sell verdict."""

from app.item_value import explicit_mod_lines, sell_verdict, stat_filters

ENGLISH = """Item Class: Body Armours
Rarity: Rare
Sanctuaire de l'oubli
Colosseum Plate
--------
Armour: 418
--------
Requires: Level 54, 86 Str
--------
Sockets: S
--------
Item Level: 59
--------
Cannot be Light Stunned (implicit)
--------
+121(120-139) to maximum Life
14(11-16) to 18(17-23) Physical Thorns damage
+28(12-29) to Stun Threshold
37(40-36)% reduced Poison Duration on you"""


def test_explicit_mods_are_the_last_block_without_ranges():
    mods = explicit_mod_lines(ENGLISH)
    assert mods[0] == "+121 to maximum Life"
    assert len(mods) == 4
    assert all("(" not in m for m in mods)
    assert "Cannot be Light Stunned" not in " ".join(mods)


def test_stat_filters_use_85_percent_of_the_roll():
    filters = stat_filters(["+121 to maximum Life"])
    assert filters == [{"text": "+121 to maximum Life", "min": 102}]


def test_sell_verdict_levels():
    assert sell_verdict({"price": {"currency": "divine", "median": 2, "listings": 10}, "total": 50})["level"] == "high"
    assert sell_verdict({"price": {"currency": "exalted", "median": 0.5, "listings": 10}, "total": 50})["level"] == "none"
    assert sell_verdict({"price": None, "total": 0})["level"] == "unknown"
