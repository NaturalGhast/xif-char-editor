"""Run the test suite and turn the result into a digest the release can bind to.

The digest is computed from a *canonical* rendering of the unittest result:
how many tests ran, how many skipped, and the sorted list of test ids that were
skipped or failed. So if a test is added, removed, renamed, made to skip, or
starts failing, the digest changes and the sealed release no longer verifies.
"""
from __future__ import annotations

import io
import json
import unittest
from pathlib import Path

from .core import PROJECT_ROOT, GateError, sha256_text

TESTS_DIR = PROJECT_ROOT / "tests"


def _load_suite() -> unittest.TestSuite:
    loader = unittest.TestLoader()
    if TESTS_DIR.is_dir():
        return loader.discover(str(TESTS_DIR), pattern="test_*.py", top_level_dir=str(PROJECT_ROOT))
    return loader.discover(str(PROJECT_ROOT), pattern="test_*.py")


def run_tests(verbose: bool = False) -> unittest.TestResult:
    """Run the suite, return the raw result (does not raise on failure)."""
    suite = _load_suite()
    buffer = io.StringIO()
    runner = unittest.TextTestRunner(stream=buffer, verbosity=2 if verbose else 1)
    result = runner.run(suite)
    # keep the human-readable output for reporting
    result.buffer_text = buffer.getvalue()  # type: ignore[attr-defined]
    return result


def _canon_ids(result: unittest.TestResult) -> tuple[list[str], list[str]]:
    def ids(tests) -> list[str]:
        out = []
        for t in tests:
            if isinstance(t, unittest.TestSuite):
                out.extend(ids(t))
            else:
                out.append(t.id())
        return sorted(out)

    return ids(result.skipped), ids(result.errors) + ids(result.failures)


def test_digest(result: unittest.TestResult) -> str:
    canon = {
        "ran": result.testsRun,
        "skipped": len(result.skipped),
        "failures": len(result.failures),
        "errors": len(result.errors),
        "skipped_ids": _canon_ids(result)[0],
        "failed_ids": _canon_ids(result)[1],
    }
    return sha256_text(json.dumps(canon, sort_keys=True, separators=(",", ":")))


def summarize_tests(result: unittest.TestResult) -> str:
    if result.wasSuccessful() and result.skipped:
        return f"Ran {result.testsRun} tests OK (skipped={len(result.skipped)})"
    if result.wasSuccessful():
        return f"Ran {result.testsRun} tests OK"
    return f"Ran {result.testsRun} tests FAILED ({len(result.failures)} failures, {len(result.errors)} errors)"


def check_against_sealed(result: unittest.TestResult, expected_digest: str) -> None:
    """Fail if the current test result is not the one the release was sealed with.

    Any changed, skipped, removed, or newly failing test changes the digest.
    """
    actual = test_digest(result)
    if actual != expected_digest:
        skipped = [t for t in _canon_ids(result)[0]]
        failed = [t for t in _canon_ids(result)[1]]
        detail = []
        if skipped:
            detail.append("now skipped/changed: " + ", ".join(skipped))
        if failed:
            detail.append("failing: " + ", ".join(failed))
        raise GateError(
            f"test results changed since the release was sealed "
            f"(expected digest {expected_digest[:12]}…, got {actual[:12]}…)."
            + (" " + "; ".join(detail) if detail else " A test was added, removed, renamed, or changed.")
        )
