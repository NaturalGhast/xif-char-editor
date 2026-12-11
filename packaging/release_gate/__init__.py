"""Release gate for xif-char-editor.

A single source of truth that ties a release's tests, build and review to the
exact commit and zip, and that refuses any publish/tag/push command unless the
human is in the loop.

The gate is *not* protection the agent can opt out of:

* The checks themselves live in this package and are hash-sealed (``gate_check.seal``).
  Any edit to the checks breaks the seal and the next run fails.
* The human holds a gate key (a secret) that the agent's environment does not have.
  ``gate_check.seal`` / ``release_gate.publish`` need it.
* Every release session runs with bypass FORCED OFF. Bypass is a per-process flag;
  the publish wrapper refuses to start when it is on.
"""
from .core import (
    GateError,
    GateKey,
    ReleaseManifest,
    load_gate_key,
    load_sealed_manifest,
    seal,
    sha256_file,
    sha256_text,
    tests_tree_digest,
    verify_release,
    CHECKS_SEAL_NAME,
    GATE_KEY_ENV,
)
from .testcheck import run_tests, summarize_tests, test_digest, check_against_sealed
from .buildcheck import build_release, zip_path_for, zip_sha256
from .reviewcheck import (
    REVIEW_PROMPT,
    build_review_brief,
    draft_notes_digest,
    write_review_report,
)
from .publishcheck import (
    classify_command,
    run_command_checked,
    PUBLISH_RE,
)
from .orchestrator import seal_release

__all__ = [
    "GateError",
    "GateKey",
    "ReleaseManifest",
    "load_gate_key",
    "load_sealed_manifest",
    "seal",
    "seal_release",
    "sha256_file",
    "sha256_text",
    "tests_tree_digest",
    "verify_release",
    "CHECKS_SEAL_NAME",
    "GATE_KEY_ENV",
    "run_tests",
    "summarize_tests",
    "test_digest",
    "check_against_sealed",
    "build_release",
    "zip_path_for",
    "zip_sha256",
    "REVIEW_PROMPT",
    "build_review_brief",
    "draft_notes_digest",
    "write_review_report",
    "classify_command",
    "run_command_checked",
    "PUBLISH_RE",
]
