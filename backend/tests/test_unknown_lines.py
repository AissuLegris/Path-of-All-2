"""LOCAL PATCH: unknown lines - flask/charm property lines, granted skills, and lines left out
instead of blocking the whole item."""

from app.item_translate import translate_item_offline

FLASK_FR = """Classe d'objet: Flacons de vie
Rareté: Magique
Flacon de vie ultime Non dilué
--------
Rend 1123 Vie sur 3,00 secondes
Consomme 10 charges sur 75 par utilisation
Contient actuellement 75 charges
--------
Prérequis :
Niveau: 50
--------
Niveau de l'objet: 62
--------
Clic droit pour boire ce Flacon. Il doit être équipé à votre ceinture pour pouvoir contenir des charges, et se remplit lorsque vous tuez des monstres ou utilisez un Puits.
"""

STAFF_FR = """Classe d'objet: Bâtons
Rareté: Rare
Fléau draconique
Bâton voltaïque
--------
Prérequis :
Niveau: 60
--------
Niveau de l'objet: 65
--------
Octroie l'Aptitude : Niveau 15 Étincelle
--------
+3 au Niveau de toutes les Aptitudes de Sort
"""


def test_flask_property_lines_are_in_the_table():
    out = translate_item_offline(FLASK_FR, allow_partial=False)
    assert out["ok"] is True, out
    text = out["text"]
    assert "Recovers 1123 Life over 3.00 Seconds" in text
    assert "Consumes 10 of 75 Charges on use" in text
    assert "Currently has 75 Charges" in text
    assert "Right click to drink" in text
    assert "Ultimate Life Flask" in text


def test_granted_skill_keeps_the_skill_name():
    out = translate_item_offline(STAFF_FR)
    assert out["ok"] is True, out
    assert "Grants Skill: Level 15 Étincelle" in out["text"]
    assert "Voltaic Staff" in out["text"]
    assert "+3 to Level of all Spell Skills" in out["text"]
    assert not out.get("dropped")


def test_non_breaking_and_plain_spaces_both_match():
    nbsp = FLASK_FR.replace("Rend 1123 Vie", "Rend 1123\u00a0Vie")
    for item in (FLASK_FR, nbsp):
        out = translate_item_offline(item, allow_partial=False)
        assert out["ok"] is True and "Recovers 1123 Life" in out["text"], out


def test_unknown_mod_line_is_left_out_not_blocking():
    item = STAFF_FR + "Une ligne inventée de 42 mots\n"
    strict = translate_item_offline(item, allow_partial=False)
    assert strict["ok"] is False and strict["unknown"] == ["Une ligne inventée de 42 mots"]
    out = translate_item_offline(item)
    assert out["ok"] is True
    assert out["dropped"] == ["Une ligne inventée de 42 mots"]
    assert "inventée" not in out["text"]


def test_unknown_header_still_blocks():
    item = STAFF_FR.replace("Classe d'objet: Bâtons", "Classe d'objet: Truc inconnu")
    out = translate_item_offline(item)
    assert out["ok"] is False
