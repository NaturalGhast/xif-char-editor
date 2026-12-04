"""Starts the XI Forever character editor in its own window (the desktop app; also the entry of the built .exe)."""
import os
import sys

if not getattr(sys, "frozen", False):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from xifedit.desktop import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
