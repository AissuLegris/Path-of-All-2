"""LOCAL PATCH 2.0.2: two copies of the app (dev folder + Setup.exe install) never share a server,
and the bundled Path of Building 2 behaves like an installed one."""

from __future__ import annotations

import os

import overlay_app as oa
from app.pob_engine import prepare_bundled_pob2


def test_overlay_reuses_only_a_server_of_the_same_installation(monkeypatch):
    own = oa.APP_ROOT_ID
    answers = {
        8765: {"status": "ok", "app_root": os.path.join(os.sep, "elsewhere", "path-of-assistant")},
        8766: {"status": "ok"},  # a 2.0.1 server or older: no identity, never reused
        8767: {"status": "ok", "app_root": own + os.sep},
    }

    def fake_get(url: str, timeout: float = 2.0):
        port = int(url.split(":")[2].split("/")[0])
        return answers.get(port)

    monkeypatch.setattr(oa, "_http_get_json", fake_get)
    assert not oa._is_own_server(8765)
    assert not oa._is_own_server(8766)
    assert oa._is_own_server(8767)
    assert not oa._is_own_server(8768)


def test_bundled_pob2_gets_installed_mode_and_its_real_program_name(tmp_path):
    (tmp_path / "Launch.lua").write_text("-- PoB2", encoding="utf-8")
    (tmp_path / "Path{space}of{space}Building-PoE2.exe").write_bytes(b"MZ")
    prepare_bundled_pob2(tmp_path)
    assert (tmp_path / "installed.cfg").is_file()
    assert (tmp_path / "Path of Building-PoE2.exe").read_bytes() == b"MZ"
    assert not (tmp_path / "Path{space}of{space}Building-PoE2.exe").exists()
    prepare_bundled_pob2(tmp_path)  # second start: nothing to do, no error
    assert (tmp_path / "Path of Building-PoE2.exe").is_file()


def test_prepare_bundled_pob2_ignores_a_folder_that_is_not_pob2(tmp_path):
    prepare_bundled_pob2(tmp_path)
    assert not (tmp_path / "installed.cfg").exists()


def test_find_pob2_program_prefers_the_bundled_copy(tmp_path, monkeypatch):
    import app.pob_engine as pe

    bundled = tmp_path / "pob2"
    bundled.mkdir()
    (bundled / "Path of Building-PoE2.exe").write_bytes(b"MZ")
    own = tmp_path / "own"
    own.mkdir()
    (own / "Path of Building-PoE2.exe").write_bytes(b"MZ")
    monkeypatch.setattr(pe, "BUNDLED_POB2_DIR", bundled)
    monkeypatch.setattr(pe, "find_pob2_install", lambda: own)
    assert pe.find_pob2_program() == bundled / "Path of Building-PoE2.exe"
    (bundled / "Path of Building-PoE2.exe").unlink()
    assert pe.find_pob2_program() == own / "Path of Building-PoE2.exe"
    (own / "Path of Building-PoE2.exe").unlink()
    assert pe.find_pob2_program() is None
