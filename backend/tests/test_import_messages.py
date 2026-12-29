"""LOCAL PATCH 2.0.3: the Importer button with a non-code text gives a clear message, and the
"pob2-local://<name>" address shown for a synced build re-reads that saved build."""

from __future__ import annotations

import asyncio
import base64
import zlib

import pytest

from app import pob_parser


def _code(xml: str) -> str:
    return base64.urlsafe_b64encode(zlib.compress(xml.encode())).decode().rstrip("=")


def test_valid_code_still_decodes():
    xml = "<PathOfBuilding><Build level='1'/></PathOfBuilding>"
    assert pob_parser.decode_pob_xml(_code(xml)) == xml


@pytest.mark.parametrize("text", ["pob2-local://Mercenaire Headache", "bonjour", "abc=="])
def test_not_a_code_gives_a_readable_message(text):
    with pytest.raises(ValueError) as exc:
        pob_parser.decode_pob_xml(text)
    assert "pas un code PoB2" in str(exc.value)
    assert "padding" not in str(exc.value).lower()


def test_local_address_reimports_the_saved_build(monkeypatch):
    seen = {}

    async def fake_import(path=None):
        seen["path"] = path
        return {"url": "pob2-local://Mercenaire Headache"}

    monkeypatch.setattr(
        pob_parser,
        "find_local_pob2_builds",
        lambda: [{"name": "Mercenaire Headache", "path": "C:/b/Mercenaire Headache.xml", "modified_at": 1.0}],
    )
    monkeypatch.setattr(pob_parser, "import_local_pob2_xml", fake_import)
    asyncio.run(pob_parser.import_pob2_build("pob2-local://Mercenaire Headache"))
    assert seen["path"] == "C:/b/Mercenaire Headache.xml"
    with pytest.raises(ValueError) as exc:
        asyncio.run(pob_parser.import_pob2_build("pob2-local://Inconnu"))
    assert "introuvable" in str(exc.value)
