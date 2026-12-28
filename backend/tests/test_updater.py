"""Tests for the update checker and safe updater."""

import asyncio
import io
import stat
import subprocess
import zipfile

import pytest
from fastapi.testclient import TestClient

from app import main as main_mod
from app import updater


def _build_zip(files: dict[str, bytes], top: str = "ariftahab-path-of-assistant-abc123") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for rel, content in files.items():
            zf.writestr(f"{top}/{rel}", content)
    return buf.getvalue()


def test_is_newer_version():
    assert updater.is_newer_version("1.5.2", "1.5.1") is True
    assert updater.is_newer_version("v1.10.0", "1.9.9") is True
    assert updater.is_newer_version("v2.0", "1.9.9") is True
    assert updater.is_newer_version("v1.5.1", "1.5.1") is False
    assert updater.is_newer_version("1.5.0", "1.5.1") is False


def test_is_protected_path():
    assert updater.is_protected_path(".env") is True
    assert updater.is_protected_path("backend/.env") is True
    assert updater.is_protected_path("backend/data/sessions.db") is True
    assert updater.is_protected_path("backend/data/sessions.db-wal") is True
    assert updater.is_protected_path("backend/data/app_settings.json") is True
    assert updater.is_protected_path("backend/data/pob_builds/hero.xml") is True
    assert updater.is_protected_path("backend/data/debug.log") is True
    assert updater.is_protected_path("backend/.venv/Scripts/python.exe") is True
    assert updater.is_protected_path("frontend/node_modules/next/package.json") is True
    assert updater.is_protected_path("backend/app/main.py") is False
    assert updater.is_protected_path("frontend/src/app/page.tsx") is False


def test_allowed_https_url():
    assert updater._is_allowed_https_url("https://api.github.com/repos/a/b/zipball/v1.5.2") is False
    assert updater._is_allowed_https_url("https://codeload.github.com/a/b/zip/refs/tags/v1.5.2") is True
    assert updater._is_allowed_https_url("https://github.com/a/b/archive/refs/tags/v1.5.2.zip") is True
    assert updater._is_allowed_https_url("https://github.com/a/b/releases/download/v1.8.0/PathOfAssistant-win.zip") is True
    assert updater._is_allowed_https_url("https://release-assets.githubusercontent.com/github-production-release-asset/1/2") is True
    assert updater._is_allowed_https_url("https://objects.githubusercontent.com/github-production-release-asset/1/2") is True
    assert updater._is_allowed_https_url("http://github.com/a/b.zip") is False
    assert updater._is_allowed_https_url("https://evil.example/payload.zip") is False


def test_safe_extract_and_apply_zip_preserves_protected_files(tmp_path):
    (tmp_path / "backend" / "data").mkdir(parents=True)
    (tmp_path / "backend" / ".env").write_text("SECRET=keep\n", encoding="utf-8")
    (tmp_path / "backend" / "data" / "sessions.db").write_bytes(b"db-keep")
    (tmp_path / "backend" / "requirements.txt").write_text("fastapi>=0.115.0\n", encoding="utf-8")

    payload = _build_zip(
        {
            "backend/app/main.py": b"# updated\n",
            "backend/requirements.txt": b"fastapi>=0.115.0\n",
            "backend/.env": b"SECRET=overwrite\n",
            "backend/data/sessions.db": b"db-wiped",
            "frontend/package.json": b'{"name": "fe"}',
        }
    )

    changed = updater._safe_extract_and_apply_zip(payload, tmp_path)
    assert changed == {"backend/app/main.py", "frontend/package.json"}
    assert (tmp_path / "backend" / "app" / "main.py").read_bytes() == b"# updated\n"
    assert (tmp_path / "backend" / ".env").read_text(encoding="utf-8") == "SECRET=keep\n"
    assert (tmp_path / "backend" / "data" / "sessions.db").read_bytes() == b"db-keep"


def test_safe_extract_rejects_traversal_and_symlinks(tmp_path):
    bad_traversal = _build_zip(
        {
            "backend/app/main.py": b"ok",
            "../escape.txt": b"bad",
        }
    )
    with pytest.raises(RuntimeError, match="unsafe file path"):
        updater._safe_extract_and_apply_zip(bad_traversal, tmp_path)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        info = zipfile.ZipInfo("repo-123/backend/app/link.py")
        info.create_system = 3
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        zf.writestr(info, "/etc/passwd")
    with pytest.raises(RuntimeError, match="symlink"):
        updater._safe_extract_and_apply_zip(buf.getvalue(), tmp_path)


def test_zip_update_is_undone_when_a_file_cannot_be_replaced(tmp_path, monkeypatch):
    (tmp_path / "backend" / "app").mkdir(parents=True)
    (tmp_path / "backend" / "app" / "main.py").write_bytes(b"old main")
    (tmp_path / "frontend").mkdir()
    (tmp_path / "frontend" / "package.json").write_bytes(b"old package")
    payload = _build_zip(
        {"backend/app/main.py": b"new", "backend/app/added.py": b"new", "frontend/package.json": b"new"}
    )
    real_replace = updater.os.replace

    def locked(src, dst):
        if str(dst).endswith("package.json"):
            raise PermissionError("file in use")
        real_replace(src, dst)

    monkeypatch.setattr(updater.os, "replace", locked)
    with pytest.raises(RuntimeError, match="was undone"):
        updater._safe_extract_and_apply_zip(payload, tmp_path)
    files = {f.relative_to(tmp_path).as_posix(): f.read_bytes() for f in tmp_path.rglob("*") if f.is_file()}
    assert files == {"backend/app/main.py": b"old main", "frontend/package.json": b"old package"}


def test_zip_update_removes_frontend_sources_the_release_dropped(tmp_path):
    (tmp_path / "frontend" / "src").mkdir(parents=True)
    (tmp_path / "frontend" / "src" / "Old.tsx").write_bytes(b"old")
    (tmp_path / "my-notes.txt").write_bytes(b"mine")
    payload = _build_zip({"backend/app/main.py": b"x", "frontend/package.json": b"{}"})
    assert "frontend/src/Old.tsx" in updater._safe_extract_and_apply_zip(payload, tmp_path)
    assert not (tmp_path / "frontend" / "src" / "Old.tsx").exists()
    assert (tmp_path / "my-notes.txt").exists()


def _git(cwd, *args):
    subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
        cwd=cwd, check=True, capture_output=True,
    )


@pytest.fixture
def git_copy(tmp_path):
    """A clone that is one commit behind its origin."""
    origin, copy = tmp_path / "origin", tmp_path / "copy"
    origin.mkdir()
    _git(origin, "init", "-b", "main")
    (origin / "a.txt").write_text("1", encoding="utf-8")
    _git(origin, "add", ".")
    _git(origin, "commit", "-m", "one")
    _git(tmp_path, "clone", str(origin), str(copy))
    (origin / "a.txt").write_text("2", encoding="utf-8")
    _git(origin, "commit", "-am", "two")
    return copy


def test_git_update_pulls_main_and_ignores_untracked_files(git_copy):
    (git_copy / "mine.txt").write_text("x", encoding="utf-8")
    assert updater._apply_git_update(git_copy) == {"a.txt"}
    assert (git_copy / "a.txt").read_text(encoding="utf-8") == "2"
    with pytest.raises(RuntimeError, match="nothing new"):
        updater._apply_git_update(git_copy)


def test_git_update_refuses_local_changes_and_other_branches(git_copy):
    (git_copy / "a.txt").write_text("edited", encoding="utf-8")
    with pytest.raises(RuntimeError, match="Local git changes"):
        updater._apply_git_update(git_copy)
    _git(git_copy, "checkout", "-b", "feature")
    with pytest.raises(RuntimeError, match="'feature'"):
        updater._apply_git_update(git_copy)


def test_post_update_installs_new_npm_packages_before_building(tmp_path, monkeypatch):
    (tmp_path / "frontend" / "node_modules").mkdir(parents=True)
    ran = []
    monkeypatch.setattr(updater.shutil, "which", lambda name: name)
    monkeypatch.setattr(
        updater, "_run_cmd",
        lambda cmd, *_a, **_kw: ran.append(cmd[1]) or subprocess.CompletedProcess(cmd, 0, "", ""),
    )
    assert updater._post_update_steps(tmp_path, {"frontend/package-lock.json"}) == []
    assert ran == ["ci", "run"]
    ran.clear()
    updater._post_update_steps(tmp_path, {"frontend/src/a.tsx"})
    assert ran == ["run"]


def test_windows_leaves_pip_to_the_launcher(tmp_path, monkeypatch):
    monkeypatch.setattr(updater.sys, "platform", "win32")
    monkeypatch.setattr(updater, "_run_cmd", lambda *_a, **_kw: pytest.fail("pip must not run in the server"))
    updater._post_update_steps(tmp_path, {"backend/requirements.txt"})
    flag = tmp_path / updater.RESTART_FLAG
    assert flag.read_text(encoding="utf-8") == "pip"
    updater.clear_restart_flag(tmp_path)
    assert flag.exists()
    flag.write_text("restart", encoding="utf-8")
    updater.clear_restart_flag(tmp_path)
    assert not flag.exists()


def test_update_route_blocks_cross_origin():
    client = TestClient(main_mod.app)
    res = client.post("/api/update", headers={"Origin": "https://evil.example"})
    assert res.status_code == 403
    res_restart = client.post("/api/update/restart", headers={"Origin": "https://evil.example"})
    assert res_restart.status_code == 403
    res_on_close = client.post("/api/update/on-close", headers={"Origin": "https://evil.example"})
    assert res_on_close.status_code == 403


def test_trigger_restart_checks_flag_platform_and_spawns_launcher(tmp_path, monkeypatch):
    monkeypatch.setattr(updater, "_last_restart_ts", 0.0)
    monkeypatch.setattr(updater.sys, "platform", "win32")
    spawned = []
    monkeypatch.setattr(updater.subprocess, "Popen", lambda cmd, **kw: spawned.append((cmd, kw)))

    assert updater.trigger_restart(tmp_path)["status"] == "not_pending"

    flag = tmp_path / updater.RESTART_FLAG
    flag.parent.mkdir(parents=True)
    flag.write_text("restart", encoding="utf-8")
    assert updater.trigger_restart(tmp_path)["status"] == "unsupported"

    launcher = tmp_path / "launch_app.ps1"
    launcher.write_text("# launcher\n", encoding="utf-8")
    main_py = tmp_path / "backend" / "app" / "main.py"
    main_py.parent.mkdir(parents=True)
    main_py.write_text('version="1.8.2"\n', encoding="utf-8")

    # On Linux without launch_app.sh, restart is unsupported
    monkeypatch.setattr(updater.sys, "platform", "linux")
    assert updater.can_restart(tmp_path) is False
    assert updater.trigger_restart(tmp_path)["status"] == "unsupported"

    # With launch_app.sh on Linux, restart spawns bash launch_app.sh --no-browser
    sh_launcher = tmp_path / "launch_app.sh"
    sh_launcher.write_text("#!/usr/bin/env bash\n", encoding="utf-8")
    assert updater.can_restart(tmp_path) is True
    res_linux = updater.trigger_restart(tmp_path)
    assert res_linux["status"] == "restarting" and res_linux["target_version"] == "1.8.2"
    assert len(spawned) == 1
    cmd_l, kw_l = spawned[0]
    assert str(sh_launcher) in cmd_l and "--no-browser" in cmd_l
    assert kw_l["start_new_session"] is True and kw_l["close_fds"] is True

    # Immediate duplicate trigger is blocked by cooldown
    assert updater.trigger_restart(tmp_path)["status"] == "busy"

    # Reset cooldown and verify Windows launcher
    monkeypatch.setattr(updater, "_last_restart_ts", 0.0)
    spawned.clear()
    monkeypatch.setattr(updater.sys, "platform", "win32")
    monkeypatch.setattr(updater.shutil, "which", lambda name: name)
    assert updater.can_restart(tmp_path) is True
    res = updater.trigger_restart(tmp_path)
    assert res["status"] == "restarting" and res["target_version"] == "1.8.2"
    assert len(spawned) == 1
    cmd, kw = spawned[0]
    assert str(launcher) in cmd and "-NoBrowser" in cmd
    assert kw["cwd"] == str(tmp_path) and kw["close_fds"] is True


def test_update_routes_use_the_signed_updater(monkeypatch):
    """LOCAL PATCH: signed updates - the routes call the updater (which checks the signature)."""
    client = TestClient(main_mod.app)
    called = []

    async def _update(*_a, **_k):
        called.append("apply")
        return {"status": "up_to_date", "message": "ok"}

    async def _check(*_a, **_k):
        called.append("check")
        return {"state": "up_to_date"}

    monkeypatch.setattr(main_mod, "apply_update", _update)
    monkeypatch.setattr(main_mod, "check_update_status", _check)
    assert client.get("/api/update/status").json() == {"state": "up_to_date"}
    assert client.post("/api/update").json()["status"] == "up_to_date"
    assert called == ["check", "apply"]


@pytest.mark.anyio
async def test_run_update_on_close_restarts_when_pending(tmp_path, monkeypatch):
    flag = tmp_path / updater.RESTART_FLAG
    flag.parent.mkdir(parents=True)
    flag.write_text("restart", encoding="utf-8")
    restarted = []
    monkeypatch.setattr(updater, "can_restart", lambda root=tmp_path: True)
    monkeypatch.setattr(
        updater,
        "trigger_restart",
        lambda root=tmp_path: restarted.append(root) or {"status": "restarting", "message": "Restarting…", "target_version": "1.9.0"},
    )
    res = await updater.run_update_on_close("1.8.6", root=tmp_path)
    assert res["status"] == "restarting"
    assert restarted == [tmp_path]


@pytest.mark.anyio
async def test_run_update_on_close_applies_and_restarts_when_available(tmp_path, monkeypatch):
    async def fake_check(current_version, force=False, root=tmp_path):
        return {"state": "update_available", "current": current_version, "latest": "1.9.0"}

    applied = []
    async def fake_apply(current_version, root=tmp_path):
        applied.append(current_version)
        return {"status": "updated", "version": "1.9.0", "restart_required": True}

    restarted = []
    monkeypatch.setattr(updater, "check_update_status", fake_check)
    monkeypatch.setattr(updater, "apply_update", fake_apply)
    monkeypatch.setattr(updater, "can_restart", lambda root=tmp_path: True)
    monkeypatch.setattr(
        updater,
        "trigger_restart",
        lambda root=tmp_path: restarted.append(root) or {"status": "restarting", "message": "Restarting…", "target_version": "1.9.0"},
    )
    res = await updater.run_update_on_close("1.8.6", root=tmp_path)
    assert res["status"] == "restarting"
    assert applied == ["1.8.6"]
    assert restarted == [tmp_path]


@pytest.mark.anyio
async def test_run_update_on_close_skips_when_up_to_date(tmp_path, monkeypatch):
    async def fake_check(current_version, force=False, root=tmp_path):
        return {"state": "up_to_date", "current": current_version, "latest": current_version}

    monkeypatch.setattr(updater, "check_update_status", fake_check)
    res = await updater.run_update_on_close("1.8.6", root=tmp_path)
    assert res["status"] == "skipped"


@pytest.mark.anyio
async def test_schedule_and_cancel_update_on_close_in_grace_period(tmp_path, monkeypatch):
    ran = []

    async def fake_run(current_version, root=tmp_path):
        ran.append(current_version)
        return {"status": "skipped"}

    monkeypatch.setattr(updater, "run_update_on_close", fake_run)
    updater.cancel_update_on_close()
    assert updater.schedule_update_on_close("1.8.6", delay_seconds=1.0, root=tmp_path) is True
    # Duplicate schedule while pending returns False
    assert updater.schedule_update_on_close("1.8.6", delay_seconds=1.0, root=tmp_path) is False
    await asyncio.sleep(0.05)
    assert updater.cancel_update_on_close() is True
    await asyncio.sleep(0.05)
    assert ran == []


def _signer(monkeypatch):
    """A throwaway Ed25519 key: the updater trusts its public half for the test."""
    import base64

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    key = Ed25519PrivateKey.generate()
    pub = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    monkeypatch.setattr(updater, "UPDATE_PUBLIC_KEY_B64", base64.b64encode(pub).decode())
    monkeypatch.setattr(
        updater, "verify_update_signature",
        lambda data, sig, public_key_b64=None: _real_verify(data, sig, base64.b64encode(pub).decode()),
    )
    return lambda data: base64.b64encode(key.sign(data))


_real_verify = updater.verify_update_signature

ASSET = "https://github.com/AissuLegris/Path-of-All-2/releases/download/v2.0.1/PathOfAll2-update.zip"


def _release(version="2.0.1"):
    async def fake_fetch(_current):
        return (
            {
                "tag_name": f"v{version}",
                "version": version,
                "html_url": f"https://github.com/AissuLegris/Path-of-All-2/releases/tag/v{version}",
                "asset_url": ASSET,
                "signature_url": ASSET + ".sig",
                "zipball_url": "",
            },
            None,
        )
    return fake_fetch


@pytest.mark.anyio
async def test_apply_update_installs_a_signed_archive(tmp_path, monkeypatch):
    updater._status_cache.clear()
    sign = _signer(monkeypatch)
    payload = _build_zip(
        {
            "backend/app/main.py": b'version="2.0.1"\n',
            "backend/requirements.txt": b"fastapi>=0.115.0\n",
            "frontend/package.json": b'{"name": "fe"}',
            "frontend/out/index.html": b"<html>new</html>",
        },
        top="PathOfAll2",
    )
    downloaded = []

    async def fake_download(url, _current, *_a):
        downloaded.append(url)
        return sign(payload) if url.endswith(".sig") else payload

    monkeypatch.setattr(updater, "_fetch_latest_release", _release())
    monkeypatch.setattr(updater, "_download_zipball", fake_download)
    monkeypatch.setattr(updater.shutil, "which", lambda _name: None)

    result = await updater.apply_update("2.0.0", root=tmp_path)
    assert result["status"] == "updated" and result["version"] == "2.0.1"
    assert downloaded == [ASSET, ASSET + ".sig"]
    assert (tmp_path / "backend" / "app" / "main.py").read_bytes() == b'version="2.0.1"\n'
    status = await updater.check_update_status("2.0.0", root=tmp_path)
    assert status["state"] == "restart_pending"


@pytest.mark.anyio
@pytest.mark.parametrize("bad", ["tampered", "unsigned", "other_key"])
async def test_an_archive_without_a_valid_signature_is_refused(tmp_path, monkeypatch, bad):
    import base64

    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    updater._status_cache.clear()
    sign = _signer(monkeypatch)
    payload = _build_zip({"backend/app/main.py": b'version="2.0.1"\n', "frontend/package.json": b"{}"}, top="P")

    async def fake_download(url, _current, *_a):
        if not url.endswith(".sig"):
            return payload + (b"x" if bad == "tampered" else b"")
        if bad == "unsigned":
            raise updater._DownloadNotFoundError("404")
        if bad == "other_key":
            return base64.b64encode(Ed25519PrivateKey.generate().sign(payload))
        return sign(payload)

    monkeypatch.setattr(updater, "_fetch_latest_release", _release())
    monkeypatch.setattr(updater, "_download_zipball", fake_download)
    result = await updater.apply_update("2.0.0", root=tmp_path)
    assert result["status"] == "failed" and "refusée" in result["message"]
    assert not (tmp_path / "backend").exists()  # nothing written


@pytest.mark.anyio
async def test_an_old_signed_archive_cannot_pose_as_a_new_release(tmp_path, monkeypatch):
    updater._status_cache.clear()
    sign = _signer(monkeypatch)
    old = _build_zip({"backend/app/main.py": b'version="1.9.0"\n', "frontend/package.json": b"{}"}, top="P")

    async def fake_download(url, _current, *_a):
        return sign(old) if url.endswith(".sig") else old

    monkeypatch.setattr(updater, "_fetch_latest_release", _release("2.0.1"))
    monkeypatch.setattr(updater, "_download_zipball", fake_download)
    result = await updater.apply_update("2.0.0", root=tmp_path)
    assert result["status"] == "failed"
    assert not (tmp_path / "backend").exists()


def test_bundled_runtime_is_never_touched_by_an_update():
    for rel in ("python/python.exe", "pob2/lua51.dll", "wheels/x.whl", "_cles-signature/cle-privee-mises-a-jour.txt"):
        assert updater.is_protected_path(rel)


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("tagged", "expected"),
    [(True, {"backend/app/main.py"}), (False, {"backend/requirements.txt", "frontend/package-lock.json"})],
)
async def test_files_updated_outside_the_app_only_need_a_restart(tmp_path, monkeypatch, tagged, expected):
    main_py = tmp_path / "backend" / "app" / "main.py"
    main_py.parent.mkdir(parents=True)
    main_py.write_text('version="1.5.1"', encoding="utf-8")
    _git(tmp_path, "init", "-b", "main")
    _git(tmp_path, "add", ".")
    _git(tmp_path, "commit", "-m", "one")
    if tagged:
        _git(tmp_path, "tag", "v1.5.1")
    main_py.write_text('version="1.5.2"', encoding="utf-8")
    _git(tmp_path, "commit", "-am", "two")

    async def fake_fetch(_current):
        return {"version": "1.5.2", "html_url": "https://github.com/x", "zipball_url": ""}, None

    steps = []
    real_steps = updater._post_update_steps
    monkeypatch.setattr(updater, "_fetch_latest_release", fake_fetch)
    monkeypatch.setattr(updater, "_apply_git_update", lambda _root: pytest.fail("there is nothing to pull"))
    monkeypatch.setattr(
        updater, "_post_update_steps", lambda root, changed: steps.append(changed) or real_steps(root, {"a.txt"})
    )

    result = await updater.apply_update("1.5.1", root=tmp_path)
    assert result["status"] == "updated" and result["version"] == "1.5.2"
    assert result["restart_required"] is True and updater.RESTART_MESSAGE in result["message"]
    assert steps == [expected]
    assert updater.restart_pending(tmp_path)  # the launcher stops the old server on the next start


def test_source_only_zip_keeps_existing_frontend_out(tmp_path):
    (tmp_path / "frontend" / "out").mkdir(parents=True)
    (tmp_path / "frontend" / "out" / "index.html").write_bytes(b"<html>keep</html>")
    payload = _build_zip({"backend/app/main.py": b"x", "frontend/package.json": b"{}"})
    changed, prebuilt = updater._extract_and_apply_zip(payload, tmp_path)
    assert prebuilt is False
    assert "frontend/out/index.html" not in changed
    assert (tmp_path / "frontend" / "out" / "index.html").read_bytes() == b"<html>keep</html>"


@pytest.mark.anyio
async def test_fetch_latest_release_uses_web_redirect_without_github_api(monkeypatch):
    requested: list[tuple[str, str]] = []

    class FakeResp:
        def __init__(self, status_code: int, location: str = "", url: str = ""):
            self.status_code = status_code
            self.headers = {"location": location} if location else {}
            self.url = url

    class FakeClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def head(self, url, **_kw):
            requested.append(("HEAD", url))
            return FakeResp(302, location=f"{updater.GITHUB_REPO_URL}/releases/tag/v1.8.0")

    monkeypatch.setattr(updater.httpx, "AsyncClient", FakeClient)
    release, err = await updater._fetch_latest_release("1.7.6")
    assert err is None
    assert release is not None
    # LOCAL PATCH (Path of All 2): the repo is AissuLegris/Path-of-All-2, the
    # update asset is the signed PathOfAll2-update.zip and there is no
    # unsigned zipball fallback any more.
    assert requested == [("HEAD", updater.GITHUB_LATEST_RELEASE_URL)]
    assert updater.GITHUB_LATEST_RELEASE_URL == "https://github.com/AissuLegris/Path-of-All-2/releases/latest"
    assert all("api.github.com" not in u for _, u in requested)
    assert release["tag_name"] == "v1.8.0"
    assert release["version"] == "1.8.0"
    base = updater.GITHUB_REPO_URL
    assert release["html_url"] == f"{base}/releases/tag/v1.8.0"
    assert release["asset_url"] == f"{base}/releases/download/v1.8.0/PathOfAll2-update.zip"
    assert release["signature_url"] == f"{base}/releases/download/v1.8.0/PathOfAll2-update.zip.sig"
    assert release["zipball_url"] == ""


@pytest.mark.anyio
async def test_fetch_latest_release_handles_no_releases_and_405_fallback(monkeypatch):
    class FakeResp:
        def __init__(self, status_code: int, location: str = ""):
            self.status_code = status_code
            self.headers = {"location": location} if location else {}
            self.url = ""

    class NoReleasesClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def head(self, _url, **_kw):
            return FakeResp(302, location=f"{updater.GITHUB_REPO_URL}/releases")

    monkeypatch.setattr(updater.httpx, "AsyncClient", NoReleasesClient)
    release, err = await updater._fetch_latest_release("1.7.6")
    assert release is None and err == "No releases found."

    class Head405Client:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def head(self, _url, **_kw):
            return FakeResp(405)

        async def get(self, _url, **_kw):
            return FakeResp(302, location=f"/{updater.GITHUB_REPO}/releases/tag/v1.9.0")

    monkeypatch.setattr(updater.httpx, "AsyncClient", Head405Client)
    release, err = await updater._fetch_latest_release("1.7.6")
    assert err is None and release is not None and release["version"] == "1.9.0"
