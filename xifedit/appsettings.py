r"""The editor's own settings (%LOCALAPPDATA%\XIForeverCharEditor\settings.json): the world folder chosen last, and
whether to check for updates."""
import json
import os

APP_DIR = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "XIForeverCharEditor")
SETTINGS = os.path.join(APP_DIR, "settings.json")


def load():
    try:
        with open(SETTINGS, "r", encoding="utf-8") as handle:
            data = json.load(handle)
            return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def get(key, default=None):
    return load().get(key, default)


def put(key, value):
    os.makedirs(APP_DIR, exist_ok=True)
    data = load()
    data[key] = value
    with open(SETTINGS, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=1)
