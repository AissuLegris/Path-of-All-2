"""LOCAL PATCH tests: Ctrl+C copies from any client language."""

from app.item_parser import is_poe_item_text
from app.item_text_table import _LABEL_LINE_RE, _Template


def test_decimal_comma_is_written_back_as_a_dot():
    t = _Template("{0}% schnellere Angriffe", "{0}% increased Attack Speed")
    assert t.apply("1,5% schnellere Angriffe") == "1.5% increased Attack Speed"


def test_full_width_colon_label():
    m = _LABEL_LINE_RE.match("レアリティ：レア")
    assert m and m.group(1) == "レアリティ" and m.group(2) == "レア"


def test_any_language_item_is_detected():
    german = "Gegenstandsklasse: Talismane\nSeltenheit: Selten\nFoo\nBar\n--------\nLeben: 10"
    japanese = "アイテムクラス：タリスマン\nレアリティ：レア\nFoo\n--------\nx"
    assert is_poe_item_text(german)
    assert is_poe_item_text(japanese)
    assert not is_poe_item_text("hello world\n--------\njust a note")


def test_unique_flavour_text_and_full_attribute_name():
    from app.item_text_table import ItemTextTable

    table = ItemTextTable(
        {
            "stats": [
                ["{0:+d} de Force", "{0:+d} to Strength"],
                ["{0:+d} de Dextérité", "{0:+d} to Dexterity"],
                ["{0:+d} d'Intelligence", "{0:+d} to Intelligence"],
                ["{0:+d} au Score d'Évasion", "{0:+d} to Evasion Rating"],
            ],
            "item_classes": {"Armures": "Body Armours"},
            "base_types": {"Tunique matelassée": "Padded Vest"},
            "labels": {"Classe d'objet": "Item Class", "Rareté": "Rarity", "Unique": "Unique", "Prérequis": "Requires"},
        }
    )
    text = (
        "Classe d'objet: Armures\nRareté: Unique\nOmbrenard\nTunique matelassée\n--------\n"
        "Prérequis : 10 Dextérité\n--------\n+118 au Score d'Évasion\n--------\n"
        "Pour attraper un animal, pensez comme un animal."
    )
    out, unknown = table.translate(text)
    assert unknown == []
    assert "Requires: 10 Dex" in out
    # the flavour text stays in the text (PoB2 ignores it) but is not reported as unknown
