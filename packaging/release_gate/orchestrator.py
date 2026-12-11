"""Seal a release end to end: build, test, review, then sign and pin.

``seal_release`` is the one operation that produces the sealed manifest. It
runs with bypass forced off and, by construction, refuses if any step is
missing. After sealing, ``verify_release`` (in core) is the only thing that can
say the release is ready, and publishcheck only lets a command through once it
passes.
"""
from __future__ import annotations

from pathlib import Path

from . import core, testcheck
from .buildcheck import build_release, zip_path_for, zip_sha256
from .core import (
    GateError,
    GateKey,
    git_head,
    seal,
    tests_tree_digest,
    verify_release,
    version_from_code,
)
from .reviewcheck import draft_notes_digest


def seal_release(draft_notes_path: Path, *,
                 commit: str | None = None,
                 key: GateKey | None = None,
                 skip_build: bool = False,
                 skip_tests: bool = False,
                 review_digest: str | None = None) -> dict:
    """Build + test + (require a review) + sign the release manifest.

    ``review_digest`` is the hash of the reviewer's report; the reviewer runs
    out-of-band in a fresh read-only session and feeds its report hash in. We
    require it: a release with no review is not sealable.

    Every digest that goes into the manifest is bound to the exact commit and
    the exact zip, so that a later change to the code, the tests, or the notes
    breaks verification.
    """
    commit = commit or git_head()
    version = version_from_code()
    core.versions_agree(version)

    if review_digest is None:
        raise GateError(
            "no review digest. Run the fresh read-only reviewer over the project + "
            "past published notes, have it cite evidence for each claim, mark "
            "anything it cannot confirm as UNVERIFIED, and pass its report hash."
        )

    # 1. Build the exact zip the user will download, and pin its identity.
    if not skip_build:
        build_release(version)
    zip_name = zip_path_for(version).name
    zip_sha = zip_sha256(version)

    # 2. Run the suite; seal both the result digest and the tree digest so any
    #    changed/skipped/removed test file breaks verify.
    if skip_tests:
        raise GateError("cannot seal without running the tests")
    result = testcheck.run_tests()
    if not result.wasSuccessful():
        raise GateError("tests are failing; cannot seal")
    t_digest = testcheck.test_digest(result)
    t_summary = testcheck.summarize_tests(result)
    t_tree = tests_tree_digest()

    # 3. Seal (sign) the manifest with the human's key.
    manifest = seal(
        zip_name=zip_name,
        zip_sha=zip_sha,
        notes_digest=draft_notes_digest(draft_notes_path),
        test_digest=t_digest,
        test_summary=t_summary,
        review_digest=review_digest,
        key=key,
        version=version,
        commit=commit,
    )

    # 4. Prove it round-trips against the current tree.
    verify_release(manifest=manifest, key=key, expected_commit=commit)
    # Belt-and-braces: the sealed tree digest must equal the live one.
    if manifest.tests_changed != t_tree:
        raise GateError("tests tree digest mismatch at seal time; refusing to release")
    return manifest


def verify_current_release(key: GateKey | None = None,
                           expected_commit: str | None = None) -> None:
    """The release-session verification: re-check the zip, the notes, the test
    tree and the check seal, and confirm the sealed manifest still matches.
    Any drift raises GateError."""
    manifest = core.load_sealed_manifest()
    verify_release(manifest=manifest, key=key, expected_commit=expected_commit)
    # Re-run the suite and prove it still matches the sealed result.
    result = testcheck.run_tests()
    if not result.wasSuccessful():
        raise GateError("tests are failing; release is not verifiable")
    testcheck.check_against_sealed(result, manifest.test_digest)
