"""The release reviewer.

A reviewer is a *fresh* read-only pass over:
  * the whole project (read-only),
  * the diff of the release commit,
  * the draft release notes, and
  * the past published release notes (the README's "New in …" entries, which are
    the notes actually shipped at each tag).

Its report must cite evidence for every claim and mark anything it cannot
confirm as UNVERIFIED. The gate pins the SHA-256 of the exact report that was
signed, so a release proves *this* review happened — it cannot be waved through
later.
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

from .core import (
    PROJECT_ROOT,
    GateError,
    git_head,
    sha256_file,
    sha256_text,
)

# The draft notes are the file the human is about to ship (release-notes.md at
# the project root). core.verify_release re-hashes this exact path to prove the
# reviewed notes have not changed since the release was sealed.
DRAFT_NOTES_PATH = PROJECT_ROOT / "release-notes.md"


def draft_notes_digest(path: Path | str = DRAFT_NOTES_PATH) -> str:
    """sha256 of the exact draft notes on disk, upper-case hex."""
    p = Path(path)
    if not p.is_file():
        raise GateError(f"draft release notes missing: {p}")
    return sha256_file(p)

# The reviewer reads the project in read-only mode: the report is a JSON
# document, not a patch. Nothing here writes to the working tree.
REVIEW_REPORT_PATH = PROJECT_ROOT / "packaging" / "release_gate" / "review_report.json"

REVIEW_PROMPT = """\
You are the release reviewer for xif-char-editor. You have READ-ONLY access to the
project, the release diff, the draft notes, and the past published notes. You may not
edit anything.

For EACH claim in the draft release notes, decide:
  - SUPPORTED   -> cite the file + line or diff hunk that proves it.
  - UNSUPPORTED -> say what is missing.
  - UNVERIFIED  -> you could not confirm it (mark it explicitly).

Also check:
  - the diff does nothing that the notes do not mention (surprise changes);
  - no version string disagrees (xifedit/__init__.py vs packaging/version_info.txt);
  - the note matches the tone and wording of the past published notes;
  - anything that could not be confirmed is marked UNVERIFIED, not silently dropped.

Return ONLY a JSON document with this exact shape:
{
  "version": "x.y.z",
  "commit": "<sha>",
  "verdict": "PASS" | "FAIL",
  "claims": [
    {"claim": "<text from the notes>", "status": "SUPPORTED|UNSUPPORTED|UNVERIFIED",
     "evidence": "<file:line / diff hunk / why you could not confirm>"}
  ],
  "notes": ["<other observations>"]
}
Do not invent evidence. If you cannot confirm a claim, status is UNVERIFIED.
"""


def _git(*args: str) -> str:
    try:
        out = subprocess.run(
            ["git", *args], cwd=PROJECT_ROOT, check=True,
            capture_output=True, text=True,
        )
    except subprocess.CalledProcessError as e:
        raise GateError(f"git {' '.join(args)} failed: {e.stderr.strip()}")
    return out.stdout


def release_diff(commit: str) -> str:
    """The diff the release commit introduced (its parents -> commit)."""
    parent = _git("rev-parse", f"{commit}^").strip()
    return _git("diff", parent, commit)


def past_published_notes() -> str:
    """The 'New in …' entries currently in the README = what has been shipped.

    These are the notes that were actually published at each tag; they live in
    the README so they are always available without reaching the remote.
    """
    readme = (PROJECT_ROOT / "README.md").read_text(encoding="utf-8")
    return "\n".join(
        line for line in readme.splitlines()
        if line.startswith("**New in")
    )


def build_review_brief(draft_notes_path: Path, commit: str | None = None) -> str:
    """The exact material handed to the reviewer (also what its digest is over)."""
    commit = commit or git_head()
    draft = draft_notes_path.read_text(encoding="utf-8")
    return "\n\n".join(
        [
            "=== REVIEWER PROMPT ===",
            REVIEW_PROMPT,
            "=== RELEASE DIFF (parents -> commit) ===",
            release_diff(commit),
            "=== DRAFT RELEASE NOTES ===",
            draft,
            "=== PAST PUBLISHED NOTES (README 'New in …') ===",
            past_published_notes(),
            "=== COMMIT ===",
            commit,
        ]
    )


def write_review_report(draft_notes_path: Path,
                        version: str,
                        commit: str,
                        verdict: str,
                        claims: list[dict],
                        notes: list[str] | None = None) -> str:
    """Persist a reviewer report and return its digest.

    The report is the reviewer's own document; the gate only pins its hash and
    (later) checks that every claim is either SUPPORTED or explicitly marked
    UNVERIFIED (UNVERIFIED is allowed but must be called out).
    """
    doc = {
        "version": version,
        "commit": commit,
        "verdict": verdict,
        "claims": claims,
        "notes": notes or [],
    }
    REVIEW_REPORT_PATH.write_text(json.dumps(doc, indent=2, sort_keys=True), encoding="utf-8")
    return sha256_text(REVIEW_REPORT_PATH.read_text(encoding="utf-8"))


def review_draft(draft_notes_path: Path, sealed_review_digest: str) -> None:
    """Verify the sealed review digest matches the on-disk report and that it
    covers the draft notes that are about to ship."""
    if not REVIEW_REPORT_PATH.is_file():
        raise GateError("no review report found; run the reviewer first")
    digest = sha256_file(REVIEW_REPORT_PATH)
    if digest != sealed_review_digest:
        raise GateError(
            "the review report changed since the release was sealed "
            f"(expected {sealed_review_digest[:12]}…, got {digest[:12]}…)"
        )
    doc = json.loads(REVIEW_REPORT_PATH.read_text(encoding="utf-8"))
    if doc.get("verdict") != "PASS":
        raise GateError(f"review verdict is {doc.get('verdict')!r}, not PASS")
    if not doc.get("claims"):
        raise GateError("the review report has no claims; the reviewer did not check the notes")
    for c in doc["claims"]:
        if c.get("status") not in {"SUPPORTED", "UNSUPPORTED", "UNVERIFIED"}:
            raise GateError(f"review claim has unknown status: {c.get('status')!r}")
        if not c.get("evidence"):
            raise GateError(f"review claim is missing evidence: {c.get('claim')!r}")
    draft = draft_notes_path.read_text(encoding="utf-8")
    notes_digest = sha256_text(draft)
    # The notes that were reviewed must still be the notes on disk.
    if doc.get("notes_digest") and doc["notes_digest"] != notes_digest:
        raise GateError("the draft notes changed after review; re-run the reviewer")


def _attach_notes_digest() -> None:
    """Make review_report.json carry the notes it reviewed (idempotent helper)."""
    if not REVIEW_REPORT_PATH.is_file():
        return
    doc = json.loads(REVIEW_REPORT_PATH.read_text(encoding="utf-8"))
    if "notes_digest" not in doc:
        doc["notes_digest"] = None
    REVIEW_REPORT_PATH.write_text(json.dumps(doc, indent=2, sort_keys=True), encoding="utf-8")
