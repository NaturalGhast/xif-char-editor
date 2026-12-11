"""Human-facing CLI for the gate.

Usage (PowerShell, from the repo root):
  .venv\\Scripts\\python.exe -m packaging.release_gate.cli seal --notes release-notes.md
  .venv\\Scripts\\python.exe -m packaging.release_gate.cli verify
  .venv\\Scripts\\python.exe -m packaging.release_gate.cli review-brief --notes release-notes.md

The agent never runs these; a human does. The wrapper strips GITHUB_TOKEN/GH_TOKEN.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

# Force bypass off for any process that enters through the gate.
os.environ["GATE_BYPASS"] = "off"

from . import core, orchestrator, reviewcheck, testcheck


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="release-gate")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("seal", help="build+test+require review, then sign the manifest")
    s.add_argument("--notes", required=True)
    s.add_argument("--review-digest", required=True,
                   help="sha256 of the reviewer's report (run the reviewer first)")
    s.add_argument("--commit", default=None)

    v = sub.add_parser("verify", help="re-check the sealed release against the current tree")
    v.add_argument("--commit", default=None)

    r = sub.add_parser("review-brief", help="print the exact reviewer brief")
    r.add_argument("--notes", required=True)

    args = p.parse_args(argv)

    try:
        if args.cmd == "seal":
            m = orchestrator.seal_release(
                draft_notes_path=Path(args.notes),
                commit=args.commit,
                review_digest=args.review_digest,
            )
            print("sealed:", m.sha256_text()[:12])
            print("version:", m.version)
            print("zip:", m.zip_name, m.zip_sha256[:12])
        elif args.cmd == "verify":
            orchestrator.verify_current_release(expected_commit=args.commit)
            print("verified: sealed release matches the current tree")
        elif args.cmd == "review-brief":
            brief = reviewcheck.build_review_brief(draft_notes_path=Path(args.notes))
            print(brief)
    except core.GateError as e:
        print("GATE ERROR:", e, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
