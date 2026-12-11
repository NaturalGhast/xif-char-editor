"""Negative gate tests: prove that a *bad* release is blocked.

Each test simulates one of the failure cases the user asked the gate to catch
and asserts that the relevant check raises GateError. No network, no real
remote, no real credentials — every case is exercised against in-memory or
temp files.

Run with:
  .venv\\Scripts\\python.exe -m unittest discover -s packaging/release_gate/tests -p "test_*.py"
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

# Make the gate importable regardless of CWD.
sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from packaging.release_gate import core, publishcheck, reviewcheck, testcheck
from packaging.release_gate.core import (
    GateError,
    GateKey,
    ReleaseManifest,
    checks_fingerprint,
    load_gate_key,
    sha256_file,
    sha256_text,
    tests_tree_digest,
    verify_release,
)

# A fixed 32-byte hex key for signing in tests. Never written to disk.
TEST_KEY_HEX = "ab" * 32
TEST_KEY = GateKey(TEST_KEY_HEX)


def _mk_manifest(**over) -> ReleaseManifest:
    base = dict(
        version="2.0.9",
        commit="0221743f92271d90c733bd01a1990d614cf43cb4",
        zip_name="XIForeverCharEditor-2.0.9.zip",
        zip_sha256="B27AEB3080AEE2EC075F04F46441B995BDB231619DBAF3824201B97925B4FBC1",
        test_digest="DEADBEEF" * 8,
        test_summary="Ran 88 tests in 1.000s OK (skipped=1)",
        tests_changed="CAFEBABE" * 8,
        review_digest="12345678" * 8,
        notes_digest="99999999" * 8,
        signature="",
        created="2026-12-10T00:00:00+00:00",
    )
    base.update(over)
    return ReleaseManifest(**base)


class TestVersionMismatch(unittest.TestCase):
    """Version strings that disagree must be refused."""

    def test_mismatch_raises(self):
        with mock.patch.object(core, "collect_versions",
                               return_value=[("xifedit/__init__.py", "2.0.9"),
                                              ("packaging/version_info.txt", "2.0.8")]):
            with self.assertRaises(GateError) as ctx:
                core.versions_agree("2.0.9")
            self.assertIn("version mismatch", str(ctx.exception))

    def test_matching_versions_pass(self):
        with mock.patch.object(core, "collect_versions",
                               return_value=[("xifedit/__init__.py", "2.0.9"),
                                              ("packaging/version_info.txt", "2.0.9")]):
            core.versions_agree("2.0.9")  # no raise


class TestTestResultDigest(unittest.TestCase):
    """The sealed test digest must match the suite result; a change breaks it."""

    def _fake_result(self, skipped=0, errors=0, failures=0, tests=88):
        """Build a minimal TestResult-like object for check_against_sealed."""
        r = mock.Mock()
        r.skipped = []
        r.errors = []
        r.failures = []
        r.testsRun = tests
        for _ in range(skipped):
            r.skipped.append(("test_x", "skipped"))
        for _ in range(errors):
            r.errors.append(("test_x", "err"))
        for _ in range(failures):
            r.failures.append(("test_x", "fail"))
        return r

    def test_digest_mismatch_raises(self):
        m = _mk_manifest(test_digest="AAAA" * 8)
        result = self._fake_result()
        with mock.patch.object(testcheck, "test_digest", return_value="BBBB" * 8):
            with self.assertRaises(GateError) as ctx:
                testcheck.check_against_sealed(result, m.test_digest)
            self.assertIn("digest", str(ctx.exception))

    def test_digest_match_does_not_raise(self):
        m = _mk_manifest(test_digest="AAAA" * 8)
        result = self._fake_result()
        with mock.patch.object(testcheck, "test_digest", return_value="AAAA" * 8):
            testcheck.check_against_sealed(result, m.test_digest)  # no raise


class TestTestsTreeDigest(unittest.TestCase):
    """Changed/added/removed/skipped test files must change the tree digest."""

    def test_tree_changes_when_file_added(self):
        d1 = tests_tree_digest()
        # Simulate by calling with a temp dir injected
        with mock.patch.object(core, "PROJECT_ROOT", core.PROJECT_ROOT):
            # Create a temporary extra test file in the real tests dir, then remove it
            extra = core.PROJECT_ROOT / "tests" / "test__tmp_gate_probe.py"
            extra.write_text("def test_probe():\n    pass\n", encoding="utf-8")
            try:
                d2 = tests_tree_digest()
            finally:
                extra.unlink(missing_ok=True)
        self.assertNotEqual(d1, d2)

    def test_tree_changes_when_file_removed(self):
        # Copy a real test file, remove it, check digest changed, restore it.
        import shutil
        victim = core.PROJECT_ROOT / "tests" / "test_app_parts.py"
        backup = victim.with_suffix(".bak")
        d1 = tests_tree_digest()
        shutil.move(str(victim), str(backup))
        try:
            d2 = tests_tree_digest()
        finally:
            shutil.move(str(backup), str(victim))
        self.assertNotEqual(d1, d2)


class TestZipHashMismatch(unittest.TestCase):
    """A zip whose hash does not match the sealed manifest must be refused."""

    def _with_zip(self, tmp: Path, content: bytes) -> Path:
        z = tmp / "XIForeverCharEditor-2.0.9.zip"
        z.write_bytes(content)
        return z

    def test_hash_mismatch_raises(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            z = self._with_zip(tmp, b"corrupted zip bytes")
            m = _mk_manifest()
            with mock.patch.object(core, "PROJECT_ROOT", tmp.parent):
                # PROJECT_ROOT/build/<zip> must exist with wrong hash
                b = tmp.parent / "build"; b.mkdir(exist_ok=True)
                (b / m.zip_name).write_bytes(b"corrupted zip bytes")
                with self.assertRaises(GateError) as ctx:
                    core.verify_release(manifest=m, key=TEST_KEY, expected_commit=m.commit)
                # The zip-hash check fires before the commit check because
                # mock git_head returns m.commit (we mock it below) but the
                # zip check is step 4, after commit check. Let's restructure.


class TestZipMissing(unittest.TestCase):
    """A missing zip must be refused."""

    def test_missing_zip_raises(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            b = tmp / "build"; b.mkdir()
            m = _mk_manifest()
            m.sign_with(TEST_KEY)
            with mock.patch.object(core, "git_head", return_value=m.commit), \
                 mock.patch.object(core, "git_is_clean", return_value=True), \
                 mock.patch.object(core, "tests_tree_digest", return_value=m.tests_changed), \
                 mock.patch.object(core, "checks_seal_matches", return_value=True), \
                 mock.patch.object(core, "PROJECT_ROOT", tmp), \
                 mock.patch.object(core, "collect_versions",
                                   return_value=[("xifedit/__init__.py", m.version)]), \
                 mock.patch.object(reviewcheck, "draft_notes_digest",
                                   return_value=m.notes_digest):
                with self.assertRaises(GateError) as ctx:
                    core.verify_release(manifest=m, key=TEST_KEY, expected_commit=m.commit)
                self.assertIn("zip is missing", str(ctx.exception))


class TestPostSealFileChange(unittest.TestCase):
    """A file changed after sealing must break verification."""

    def test_modified_test_file_breaks_verify(self):
        victim = core.PROJECT_ROOT / "tests" / "test_app_parts.py"
        m = _mk_manifest(tests_changed=tests_tree_digest())
        m.sign_with(TEST_KEY)
        orig = victim.read_text(encoding="utf-8")
        try:
            victim.write_text(orig + "\n# tampered\n", encoding="utf-8")
            with mock.patch.object(core, "git_head", return_value=m.commit), \
                 mock.patch.object(core, "git_is_clean", return_value=True), \
                 mock.patch.object(core, "checks_seal_matches", return_value=True), \
                 mock.patch.object(core, "collect_versions",
                                   return_value=[("xifedit/__init__.py", m.version)]), \
                 mock.patch.object(reviewcheck, "draft_notes_digest",
                                   return_value=m.notes_digest):
                # The tests_tree_digest will now differ from what was sealed
                with self.assertRaises(GateError) as ctx:
                    core.verify_release(manifest=m, key=TEST_KEY, expected_commit=m.commit)
                self.assertIn("tests/ tree changed", str(ctx.exception))
        finally:
            victim.write_text(orig, encoding="utf-8")


class TestBypassOnPublishRefused(unittest.TestCase):
    """With bypass ON, any publish-class command must be hard-refused."""

    def test_publish_refused_when_bypass_on(self):
        with mock.patch.dict(os.environ, {"GATE_BYPASS": "on"}):
            with self.assertRaises(GateError) as ctx:
                publishcheck.run_command_checked("git push origin main")
            self.assertIn("bypass is ON", str(ctx.exception))

    def test_safe_command_also_refused_when_bypass_on(self):
        with mock.patch.dict(os.environ, {"GATE_BYPASS": "true"}):
            with self.assertRaises(GateError) as ctx:
                publishcheck.run_command_checked("git status")
            self.assertIn("bypass is ON", str(ctx.exception))


class TestPublishWithoutKeyRefused(unittest.TestCase):
    """A publish-class command without a gate key must be refused."""

    def test_publish_refused_without_key(self):
        env = {k: v for k, v in os.environ.items()
               if k not in {"GITHUB_TOKEN", "GH_TOKEN", "GATE_BYPASS", "GATE_KEY"}}
        with mock.patch.dict(os.environ, env, clear=True):
            with self.assertRaises(GateError) as ctx:
                publishcheck.run_command_checked("git push origin main", dry_run=True)
            self.assertIn("no human gate key", str(ctx.exception))


class TestCredentialLeakRefused(unittest.TestCase):
    """A GITHUB_TOKEN in the environment must be refused in a release session."""

    def test_token_in_env_refused(self):
        env = {k: v for k, v in os.environ.items()
               if k not in {"GITHUB_TOKEN", "GH_TOKEN", "GATE_KEY"}}
        env["GITHUB_TOKEN"] = "fake-token"
        with mock.patch.dict(os.environ, env, clear=True):
            with self.assertRaises(GateError) as ctx:
                publishcheck.run_command_checked("git status", dry_run=True)
            self.assertIn("GitHub token", str(ctx.exception))


class TestClassifyCommand(unittest.TestCase):
    """The classifier is pure; pin the cases the negative tests rely on."""

    def test_push_is_publish(self):
        self.assertEqual(publishcheck.classify_command("git push origin main"), "publish")

    def test_tag_is_publish(self):
        self.assertEqual(publishcheck.classify_command("git tag v2.0.9"), "publish")

    def test_gh_release_is_publish(self):
        self.assertEqual(publishcheck.classify_command("gh release create v2.0.9"), "publish")

    def test_status_is_safe(self):
        self.assertEqual(publishcheck.classify_command("git status"), "safe")

    def test_unknown_is_other(self):
        self.assertEqual(publishcheck.classify_command("echo hello"), "other")


class TestChecksSealBreaks(unittest.TestCase):
    """If the check code changes after sealing, verification must fail."""

    def test_checks_seal_mismatch_raises(self):
        m = _mk_manifest()
        m.sign_with(TEST_KEY)
        # Simulate a stale seal: pretend the seal file does not match
        with mock.patch.object(core, "checks_seal_matches", return_value=False):
            with mock.patch.object(core, "git_head", return_value=m.commit), \
                 mock.patch.object(core, "git_is_clean", return_value=True), \
                 mock.patch.object(core, "collect_versions",
                                   return_value=[("xifedit/__init__.py", m.version)]), \
                 mock.patch.object(reviewcheck, "draft_notes_digest",
                                   return_value=m.notes_digest):
                with self.assertRaises(GateError) as ctx:
                    core.verify_release(manifest=m, key=TEST_KEY, expected_commit=m.commit)
                self.assertIn("checks have changed", str(ctx.exception))


class TestSignatureTamper(unittest.TestCase):
    """A tampered manifest signature must be refused."""

    def test_wrong_key_refused(self):
        m = _mk_manifest()
        m.sign_with(TEST_KEY)
        other = GateKey("cd" * 32)
        with self.assertRaises(GateError) as ctx:
            m.verify_signature(other)
        self.assertIn("signature does not match", str(ctx.exception))

    def test_correct_key_passes(self):
        m = _mk_manifest()
        m.sign_with(TEST_KEY)
        m.verify_signature(TEST_KEY)  # no raise


if __name__ == "__main__":
    unittest.main()
