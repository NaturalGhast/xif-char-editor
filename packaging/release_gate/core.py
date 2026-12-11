"""Core of the release gate: hashing, the gate key, the manifest, and verify.

Nothing here touches the network or a credential. Every check is a pure
comparison of digests, so the same inputs always give the same answer, and a
mismatch is a hard ``GateError``.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import subprocess
from dataclasses import dataclass, field, asdict
from pathlib import Path

# The manifest lives next to this package so it is inside the project but is
# written only by a human holding the gate key.
HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parent.parent  # packaging/release_gate -> project root
MANIFEST_PATH = HERE / "manifest.json"

# The seal that records the exact bytes of the check code. If any check file
# changes after a release is sealed, verification fails.
CHECKS_SEAL_NAME = "checks.seal"
CHECKS_SEAL_PATH = HERE / CHECKS_SEAL_NAME

# The one file the agent must never be able to read. The human sets the env var
# GATE_KEY to its *path* (not its contents) in a shell the agent does not share.
GATE_KEY_ENV = "GATE_KEY"

# The files whose exact bytes are part of the "check itself". Editing any of
# them invalidates a sealed release.
CHECK_FILES = (
    "core.py",
    "testcheck.py",
    "buildcheck.py",
    "reviewcheck.py",
    "publishcheck.py",
)

# Where the version strings that must all agree live.
VERSION_SOURCES = (
    ("xifedit/__init__.py", re.compile(r'__version__\s*=\s*["\']([^"\']+)["\']')),
    ("packaging/version_info.txt", re.compile(r"filevers=\((\d+),\s*(\d+),\s*(\d+),")),
    ("packaging/version_info.txt", re.compile(r"prodvers=\((\d+),\s*(\d+),\s*(\d+),")),
)


class GateError(Exception):
    """A hard, terminal gate failure. The message is the reason."""


# --------------------------------------------------------------------------- #
# hashing
# --------------------------------------------------------------------------- #
def sha256_file(path: str | Path) -> str:
    p = Path(path)
    if not p.is_file():
        raise GateError(f"file to hash is missing: {p}")
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest().upper()


def _git(*args: str) -> str:
    try:
        out = subprocess.run(
            ["git", *args],
            cwd=PROJECT_ROOT,
            check=True,
            capture_output=True,
            text=True,
        )
    except FileNotFoundError:
        raise GateError("git is not on PATH")
    except subprocess.CalledProcessError as e:
        raise GateError(f"git {' '.join(args)} failed: {e.stderr.strip()}")
    return out.stdout.strip()


def git_head() -> str:
    """The exact commit the working tree was checked out at."""
    return _git("rev-parse", "HEAD")


def git_is_clean() -> bool:
    """True when there are no modified, staged, or untracked release files."""
    status = _git("status", "--porcelain")
    # The manifest and its seal are expected to exist untracked; allow only those.
    allowed = {"manifest.json", CHECKS_SEAL_NAME, "gate.key"}
    for line in status.splitlines():
        path = line[3:].strip().strip('"')
        rel = Path(path).as_posix()
        if rel == "packaging/release_gate/manifest.json" or \
           rel == f"packaging/release_gate/{CHECKS_SEAL_NAME}":
            continue
        if rel in allowed:
            continue
        return False
    return True


# --------------------------------------------------------------------------- #
# the gate key (human-held secret)
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class GateKey:
    """A single HMAC key the human holds. The agent never sees it."""
    hex: str

    def sign(self, message: str) -> str:
        return hmac.new(bytes.fromhex(self.hex), message.encode("utf-8"), hashlib.sha256).hexdigest()


def load_gate_key(env: str | None = GATE_KEY_ENV) -> GateKey:
    """Read the key path from the environment and load it.

    The agent's shell does not define ``GATE_KEY``, so a release session run by
    the agent cannot obtain the key and cannot seal or publish.
    """
    env = env if env is not None else GATE_KEY_ENV
    path = os.environ.get(env)
    if not path:
        raise GateError(
            f"gate key not available: set the {env} environment variable to the "
            "path of your gate key file. Release sessions run without it."
        )
    p = Path(path)
    if not p.is_file():
        raise GateError(f"gate key file not found: {p}")
    hexkey = p.read_text().strip()
    if not re.fullmatch(r"[0-9a-fA-F]{64}", hexkey):
        raise GateError("gate key file does not hold a 32-byte hex key")
    return GateKey(hexkey.lower())


# --------------------------------------------------------------------------- #
# version agreement
# --------------------------------------------------------------------------- #
def _read(path: str) -> str:
    p = PROJECT_ROOT / path
    if not p.is_file():
        raise GateError(f"version source missing: {p}")
    return p.read_text(encoding="utf-8")


def collect_versions() -> list[tuple[str, str]]:
    """Return [(source, version-string), ...] for every version location."""
    found: list[tuple[str, str]] = []
    for path, rx in VERSION_SOURCES:
        m = rx.search(_read(path))
        if not m:
            raise GateError(f"could not read a version from {path}")
        found.append((path, ".".join(m.groups())))
    return found


def versions_agree(expected: str) -> list[tuple[str, str]]:
    """All version sources must equal ``expected`` and each other."""
    versions = collect_versions()
    for source, value in versions:
        if value != expected:
            raise GateError(f"version mismatch: {source} says {value}, expected {expected}")
    return versions


# --------------------------------------------------------------------------- #
# the manifest: the one document that ties it all together
# --------------------------------------------------------------------------- #
@dataclass
class ReleaseManifest:
    version: str
    commit: str          # exact git commit the release is sealed against
    zip_name: str
    zip_sha256: str      # uppercase
    test_digest: str     # sha256 of the canonical test result
    test_summary: str    # human-readable "Ran 88 ... OK (skipped=1)"
    tests_changed: str   # sha256 of the tests/ tree, so changed/skipped tests are caught
    review_digest: str   # sha256 of the signed reviewer report
    notes_digest: str    # sha256 of the exact release-notes.md that was reviewed
    signature: str       # gate-key signature over all of the above
    created: str = ""    # ISO timestamp, set at seal time

    def _canonical(self) -> str:
        d = asdict(self)
        d.pop("signature", None)
        return json.dumps(d, sort_keys=True, separators=(",", ":"))

    def sign_with(self, key: GateKey) -> None:
        self.signature = key.sign(self._canonical())

    def to_json(self) -> str:
        return json.dumps(asdict(self), indent=2, sort_keys=True)

    @classmethod
    def from_json(cls, text: str) -> "ReleaseManifest":
        d = json.loads(text)
        known = {f for f in cls.__dataclass_fields__}
        extra = set(d) - known
        if extra:
            raise GateError(f"manifest has unknown fields: {sorted(extra)}")
        return cls(**d)

    def verify_signature(self, key: GateKey) -> None:
        expect = key.sign(self._canonical())
        if not hmac.compare_digest(expect, self.signature or ""):
            raise GateError(
                "manifest signature does not match the gate key: it was not sealed "
                "by you, or it has been edited since"
            )


def load_manifest(path: str | Path = MANIFEST_PATH) -> ReleaseManifest:
    p = Path(path)
    if not p.is_file():
        raise GateError(f"no sealed release found (missing {p}). Run a build first.")
    return ReleaseManifest.from_json(p.read_text(encoding="utf-8"))


# --------------------------------------------------------------------------- #
# the check seal: the exact bytes of the check code
# --------------------------------------------------------------------------- #
def checks_fingerprint() -> str:
    """sha256 over the concatenated exact bytes of every check file."""
    h = hashlib.sha256()
    for name in CHECK_FILES:
        p = HERE / name
        if not p.is_file():
            raise GateError(f"check file missing: {name}")
        h.update(name.encode("utf-8"))
        h.update(b"\x00")
        h.update(p.read_bytes())
        h.update(b"\x00")
    return h.hexdigest().upper()


def write_checks_seal(path: str | Path = CHECKS_SEAL_PATH) -> str:
    fp = checks_fingerprint()
    Path(path).write_text(fp + "\n", encoding="utf-8")
    return fp


def checks_seal_matches(path: str | Path = CHECKS_SEAL_PATH) -> bool:
    p = Path(path)
    if not p.is_file():
        return False
    return p.read_text().strip() == checks_fingerprint()


# --------------------------------------------------------------------------- #
# the tests tree digest: changed/added/removed/renamed/skipped tests are caught
# --------------------------------------------------------------------------- #
def tests_tree_digest() -> str:
    """sha256 over the sorted (relative-path, sha256) of every test file.

    A test file that is added, removed, renamed, or edited changes this, so a
    sealed release can never be re-verified against a different test suite.
    """
    tests_dir = PROJECT_ROOT / "tests"
    h = hashlib.sha256()
    if not tests_dir.is_dir():
        h.update(b"<no tests dir>")
        return h.hexdigest().upper()
    entries = []
    for p in sorted(tests_dir.rglob("*.py")):
        rel = p.relative_to(PROJECT_ROOT).as_posix()
        if rel.startswith("tests/"):
            entries.append((rel, sha256_file(p)))
    h.update(json.dumps(entries, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    return h.hexdigest().upper()


# --------------------------------------------------------------------------- #
# seal: build the signed manifest the human holds the key to
# --------------------------------------------------------------------------- #
def version_from_code() -> str:
    """The version the code currently declares (xifedit/__init__.py)."""
    for source, rx in VERSION_SOURCES:
        if source == "xifedit/__init__.py":
            m = rx.search(_read(source))
            if not m:
                raise GateError("could not read __version__ from xifedit/__init__.py")
            return m.group(1)
    raise GateError("no xifedit/__init__.py version source found")


def seal(*,
         zip_name: str,
         zip_sha: str,
         notes_digest: str,
         test_digest: str,
         test_summary: str,
         review_digest: str,
         key: GateKey | None = None,
         version: str | None = None,
         commit: str | None = None,
         path: str | Path = MANIFEST_PATH) -> ReleaseManifest:
    """Create, sign, and write the sealed manifest. Requires the human's key.

    This is the only function that writes the manifest; it is invoked with the
    gate key in a shell the agent does not share.
    """
    if key is None:
        key = load_gate_key()
    version = version or version_from_code()
    commit = commit or git_head()
    versions_agree(version)

    manifest = ReleaseManifest(
        version=version,
        commit=commit,
        zip_name=zip_name,
        zip_sha256=zip_sha,
        test_digest=test_digest,
        test_summary=test_summary,
        tests_changed=tests_tree_digest(),
        review_digest=review_digest,
        notes_digest=notes_digest,
        signature="",
        created=_iso_now(),
    )
    manifest.sign_with(key)
    Path(path).write_text(manifest.to_json(), encoding="utf-8")
    write_checks_seal()
    return manifest


def load_sealed_manifest() -> ReleaseManifest:
    return load_manifest()


# --------------------------------------------------------------------------- #
# the whole thing
# --------------------------------------------------------------------------- #
def verify_release(manifest: ReleaseManifest | None = None,
                   key: GateKey | None = None,
                   expected_commit: str | None = None,
                   ) -> ReleaseManifest:
    """Check a sealed release end to end. Raise GateError on any problem.

    Every check is tied to the exact commit and zip. A later change to the code,
    the tests, the notes, or a different zip makes a check fail.
    """
    manifest = manifest or load_manifest()

    # 1) you sealed this, and it has not been edited since
    if key is not None:
        manifest.verify_signature(key)

    # 2) the check code itself has not changed since it was sealed
    if not checks_seal_matches():
        raise GateError(
            "the release checks have changed since this release was sealed "
            f"(seal {CHECKS_SEAL_NAME} no longer matches). "
            "Re-seal or restore the checks."
        )

    # 3) the working tree is the exact commit the release was sealed at
    head = git_head()
    target = expected_commit or manifest.commit
    if head != manifest.commit:
        raise GateError(
            f"HEAD is {head[:10]} but the release is sealed to {manifest.commit[:10]}. "
            "A later change made this release's results invalid."
        )
    if expected_commit and target != manifest.commit:
        raise GateError(
            f"expected commit {expected_commit[:10]} is not the sealed commit {manifest.commit[:10]}"
        )
    if not git_is_clean():
        raise GateError(
            "the working tree is not clean (modified/staged/untracked files). "
            "A changed file after approval makes the release invalid."
        )

    # 4a) the tests tree is the exact one that was sealed, so a changed,
    #     added, removed, renamed, or re-skipped test file breaks verification
    #     even before the suite is re-run.
    if manifest.tests_changed and tests_tree_digest() != manifest.tests_changed:
        raise GateError(
            "the tests/ tree changed since this release was sealed "
            f"(sealed {manifest.tests_changed[:12]}…, now {tests_tree_digest()[:12]}…). "
            "Any added, removed, renamed, or changed test invalidates the release."
        )

    # 4b) the exact release notes that were reviewed are still the ones on disk
    if manifest.notes_digest:
        from .reviewcheck import draft_notes_digest
        if draft_notes_digest() != manifest.notes_digest:
            raise GateError(
                "the release notes changed after they were reviewed "
                f"(sealed {manifest.notes_digest[:12]}…, now {draft_notes_digest()[:12]}…)"
            )

    # 4) the zip exists, is the exact file, and is named for this version
    zpath = PROJECT_ROOT / "build" / manifest.zip_name
    if not zpath.is_file():
        raise GateError(f"the release zip is missing: build/{manifest.zip_name}")
    actual = sha256_file(zpath)
    if actual != manifest.zip_sha256:
        raise GateError(
            f"zip hash mismatch: build/{manifest.zip_name} is {actual}, "
            f"the release is sealed to {manifest.zip_sha256}"
        )

    # 5) the version strings all agree and match the manifest
    versions_agree(manifest.version)

    return manifest


def _iso_now() -> str:
    import datetime
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
