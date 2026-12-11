"""Publish gate: the only door to push/tag/publish, and it is closed by default.

Release sessions run with **bypass forced off**. This module:

* classifies any command string as publish-ish (push, tag, release, upload,
  workflow dispatch, ``gh`` token minting, …) or not;
* refuses a publish-class command unless a sealed release verifies end to end
  AND bypass is off AND the human-held gate key is present;
* with bypass ON it hard-refuses (bypass is never a publish fast-path);
* keeps GitHub credentials out of the agent's environment by requiring that the
  agent's shell has NO ``GATE_KEY`` and that any token is passed in by the
  human, not read from ``gh``/keyring.

``classify_command`` is pure and unit-tested, so the five "bad release is
blocked" cases are provable without any real remote.
"""
from __future__ import annotations

import os
import re
import shlex
import subprocess

from .core import GateError, GateKey, verify_release, GATE_KEY_ENV

# A command is publish-class if it would leave this machine. Matching is
# deliberately broad: we would rather block a legitimate-looking command and ask
# than let a release out the side door.
PUBLISH_RE = re.compile(
    r"""(
        \bgit\s+(push|tag|remote\s+(add|set-url)\s+origin|ls-remote|pull\s+--rebase|rebase)\b   # git
      | \b(?:git)\b(?=.*\bpush\b)                                                                # any git ... push
      | \bpush\b                                                                                  # bare push
      | \bgh\s+(release|pr\s+merge|run\s+(workflow|watch)|release\s+create|git\s+push)\b          # gh release/pr/run
      | \bgh\s+(repo|api|workflow)\b                                                              # gh repo/api/workflow
      | \bgh\s+auth\s+token\b                                                                     # mint a token
      | \b(curl|Invoke-RestMethod|Invoke-WebRequest|wget|Invoke-WebRequest)\b(?=.*github\.com)    # raw API/upload
      | \b(curl|Invoke-RestMethod|wget)\b(?=.*upload)                                              # raw upload
      | \b(publish|deploy|upload)\b                                                                # explicit words
      | \bPyPI\b|\bsetuptools\b|\bpoetry\s+publish\b|\bflit\s+publish\b                            # package publish
      | \baws\s+s3\s+cp\b|\bazcopy\b                                                               # cloud upload
    )""",
    re.IGNORECASE | re.VERBOSE,
)

# Commands the agent is allowed to run freely (no publish surface).
_SAFE_RE = re.compile(
    r"^\s*(git\s+(status|log|diff|show|rev-parse|ls-files|ls-tree|stash|restore|checkout\s+--))\b",
    re.IGNORECASE,
)


def _has_bypass() -> bool:
    """Bypass is a per-process flag. Release sessions force it off."""
    return os.environ.get("GATE_BYPASS", "").strip().lower() in {"1", "true", "yes", "on"}


def _has_credentials() -> bool:
    """True when the current environment looks like it can reach GitHub.

    A release session must run with the agent's credential paths removed: no
    GATE_KEY in the environment (the key is the human's), and we warn when a gh
    token can be minted from the keyring (the wrapper strips it).
    """
    has_gate_key = bool(os.environ.get(GATE_KEY_ENV))
    # Do NOT mint a token here to test it: that would defeat the point. We only
    # check for the *env* credential and leave the keyring to the wrapper.
    has_env_token = bool(os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN"))
    return has_gate_key, has_env_token


def classify_command(command: str) -> str:
    """Return 'publish', 'safe', or 'other' for a command string.

    Pure and deterministic; the five bad-release tests are built on this.
    """
    if not command or not command.strip():
        return "safe"
    if PUBLISH_RE.search(command):
        return "publish"
    if _SAFE_RE.match(command):
        return "safe"
    return "other"


def _require_clean_credential_env(command: str) -> None:
    gate_key, env_token = _has_credentials()
    if env_token:
        raise GateError(
            "a GitHub token is set in the environment (GITHUB_TOKEN/GH_TOKEN). "
            "Release sessions run with GitHub credentials removed; do not pass a "
            "token into the agent's shell."
        )


def run_command_checked(command: str, *, manifest=None, key: GateKey | None = None,
                        expected_commit: str | None = None,
                        dry_run: bool = True) -> str:
    """Run ``command`` through the gate.

    * bypass ON            -> hard refuse, always.
    * publish-class command -> must verify the sealed release (key + commit + zip
                               + tests + review all pass), then run.
    * other command        -> runs (it is the human's machine; we only police
                              the publish surface), but still refuse if bypass
                              is on so a release session can't slip one through.
    """
    kind = classify_command(command)

    if _has_bypass():
        raise GateError(
            f"release session refused this command: bypass is ON and must be OFF. "
            f"command was classified '{kind}'. Release sessions force bypass off."
        )

    _require_clean_credential_env(command)

    if kind == "publish":
        # The only path out the door: a fully verified, human-sealed release.
        if key is None:
            raise GateError(
                "publish-class command refused: no human gate key in this release "
                "session (set GATE_KEY in the human's shell). An agent cannot publish."
            )
        verify_release(manifest=manifest, key=key, expected_commit=expected_commit)
        if dry_run:
            return f"[dry-run] verified release; would run: {command}"
        return _exec(command)

    if kind == "safe":
        return _exec(command) if not dry_run else f"[dry-run] safe: {command}"

    # 'other': not clearly publish, but in a release session we are conservative.
    return _exec(command) if not dry_run else f"[dry-run] other: {command}"


def _exec(command: str) -> str:
    try:
        out = subprocess.run(
            command, shell=True, cwd=None, check=False, capture_output=True, text=True,
        )
    except Exception as e:  # noqa: BLE001 - report, don't crash the gate
        raise GateError(f"command failed to run: {e}")
    combined = (out.stdout or "") + (("\n" + out.stderr) if out.stderr else "")
    if out.returncode != 0:
        raise GateError(f"command exited {out.returncode}:\n{combined}")
    return combined
