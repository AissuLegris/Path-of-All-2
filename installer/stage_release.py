"""Path of All 2 - stage the Windows all-in-one release (run by .github/workflows/release.yml).

Builds, under dist/:
  stage/PathOfAll2/        what the installer copies: app files + prebuilt interface + Python + wheels + PoB2
  PathOfAll2-update.zip    the app files only, for the in-app updater (signed by sign_update.py)

Usage (Windows runner, after the interface is built):
  python installer/stage_release.py --python-dir <clean Python install> --pob2-dir <PoB2 source checkout>
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
TOP = "PathOfAll2"
UPDATE_ZIP = "PathOfAll2-update.zip"

# Never shipped: personal files, development tools, CI, tests, the signing keys
EXCLUDED_PREFIXES = (
    ".github/", "_install/", "_cles-signature/", "backend/tests/", "dist/", "docs/",
    "frontend/node_modules/", "frontend/.next/",
)
EXCLUDED_EXACT = {
    ".gitignore", ".gitattributes", "Dockerfile", "docker-compose.yml", "backend/Dockerfile", "glama.json",
    "install-log.txt", "mise-a-jour-log.txt", "diagnostic-ia-log.txt", "filtre-ours-regles.txt",
    "installer-securise.ps1", "mise-a-jour.ps1", "mise-a-jour.vbs", "toutes-les-langues.ps1",
    "assets/demo-thumbnail.jpg", "assets/overlay-demo-thumbnail.jpg", "assets/screenshot.jpg",
    "installer/stage_release.py", "installer/sign_update.py", "installer/PathOfAll2.iss",
}
# Folders that only the installer brings: never in an update
RUNTIME_DIRS = ("python", "wheels", "pob2")


def version() -> str:
    text = (ROOT / "backend" / "app" / "main.py").read_text(encoding="utf-8")
    match = re.search(r'^\s*version="([^"]+)"', text, re.MULTILINE)
    if not match:
        raise SystemExit("No version in backend/app/main.py")
    return match.group(1)


def app_files() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True).stdout
    files = [f for f in out.decode("utf-8").split("\0") if f]
    keep = []
    for rel in files:
        if rel in EXCLUDED_EXACT or rel.startswith(EXCLUDED_PREFIXES):
            continue
        if rel.endswith((".log", ".pyc")) or "/__pycache__/" in f"/{rel}":
            continue
        keep.append(rel)
    out_dir = ROOT / "frontend" / "out"
    if not (out_dir / "index.html").is_file():
        raise SystemExit("frontend/out is missing: build the interface first (npm run build).")
    keep += [p.relative_to(ROOT).as_posix() for p in out_dir.rglob("*") if p.is_file()]
    return sorted(set(keep))


def copy_pob2(src: Path, dest: Path) -> None:
    """The layout of an installed PoB2: src/ and runtime/ merged at the top."""
    if not (src / "src" / "Launch.lua").is_file() or not (src / "runtime" / "lua51.dll").is_file():
        raise SystemExit(f"{src} is not a Path of Building 2 checkout (src/Launch.lua, runtime/lua51.dll).")
    shutil.copytree(src / "src", dest, dirs_exist_ok=True)
    shutil.copytree(src / "runtime", dest, dirs_exist_ok=True)
    for name in ("manifest.xml", "LICENSE.md", "changelog.txt", "help.txt"):
        if (src / name).is_file():
            shutil.copy2(src / name, dest / name)
    # Like the official PoB2 installer: installed mode (builds saved in Documents, not in this
    # folder) and the program under its real name (the source tree spells the spaces {space})
    (dest / "installed.cfg").write_text("", encoding="utf-8")
    repo_exe = dest / "Path{space}of{space}Building-PoE2.exe"
    if repo_exe.is_file():
        repo_exe.rename(dest / "Path of Building-PoE2.exe")
    if not (dest / "Path of Building-PoE2.exe").is_file():
        raise SystemExit("Path of Building-PoE2.exe is missing from the PoB2 runtime.")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--python-dir", required=True, type=Path)
    ap.add_argument("--pob2-dir", required=True, type=Path)
    ap.add_argument("--wheels-dir", required=True, type=Path)
    args = ap.parse_args()

    stage = DIST / "stage" / TOP
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(parents=True)
    files = app_files()
    for rel in files:
        target = stage / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / rel, target)

    # The update archive: app files only, under one top folder (what app/updater.py expects)
    DIST.mkdir(exist_ok=True)
    with zipfile.ZipFile(DIST / UPDATE_ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel in files:
            zf.write(ROOT / rel, f"{TOP}/{rel}")

    print("Copying Python...", flush=True)
    shutil.copytree(args.python_dir, stage / "python", ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    print("Copying wheels...", flush=True)
    shutil.copytree(args.wheels_dir, stage / "wheels")
    print("Copying Path of Building 2...", flush=True)
    copy_pob2(args.pob2_dir, stage / "pob2")
    for runtime in RUNTIME_DIRS:
        assert (stage / runtime).is_dir(), runtime
    print(f"VERSION={version()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
