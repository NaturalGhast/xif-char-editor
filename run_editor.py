"""Starts the XI Forever character editor: run with the venv's Python (see README)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from xifedit.server import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
