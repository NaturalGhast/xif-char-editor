"""Build the release zip and pin its identity.

The build itself is the existing packaging\\build.ps1 (PyInstaller -> zip). This
module runs it, then records the exact zip filename and SHA-256 so the release
can later prove "this is the file the user will download."
"""
from __future__ import annotations

import subprocess
from pathlib import Path

from .core import PROJECT_ROOT, GateError, sha256_file


def zip_path_for(version: str) -> Path:
    return PROJECT_ROOT / "build" / f"XIForeverCharEditor-{version}.zip"


def build_release(version: str, *, use_powershell: bool = True) -> Path:
    """Run packaging\\build.ps1 and return the produced zip path.

    The script names the zip from ``xifedit.__version__``; we refuse if it
    does not match ``version``.
    """
    expected = zip_path_for(version)
    ps1 = PROJECT_ROOT / "packaging" / "build.ps1"
    if use_powershell:
        if not ps1.is_file():
            raise GateError(f"build script missing: {ps1}")
        try:
            subprocess.run(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps1)],
                cwd=str(PROJECT_ROOT),
                check=True,
            )
        except FileNotFoundError:
            raise GateError("powershell is not on PATH")
        except subprocess.CalledProcessError as e:
            raise GateError(f"build.ps1 failed (exit {e.returncode})")

    if not expected.is_file():
        # The build may have produced a different name; find it.
        zips = sorted((PROJECT_ROOT / "build").glob("XIForeverCharEditor-*.zip"))
        if len(zips) == 1:
            actual = zips[0].name
        else:
            raise GateError(
                f"build did not produce build/{expected.name}; "
                f"found {[z.name for z in zips]}"
            )
        if actual != expected.name:
            raise GateError(
                f"build produced {actual} but the version says {expected.name}; "
                "xifedit.__version__ must match the release version"
            )
        return expected

    return expected


def zip_sha256(version: str) -> str:
    p = zip_path_for(version)
    if not p.is_file():
        raise GateError(f"release zip missing: {p}")
    return sha256_file(p)
