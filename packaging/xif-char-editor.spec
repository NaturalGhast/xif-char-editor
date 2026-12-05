# PyInstaller recipe for the desktop app. Build (from the project folder):
#     .venv\Scripts\python.exe -m PyInstaller packaging\xif-char-editor.spec --noconfirm
# Result: dist\XIForeverCharEditor\XIForeverCharEditor.exe (the whole folder is the app: zip it to share it).
import os

ROOT = os.path.dirname(SPECPATH)

# The editor loads the world's own launcher modules (backups, starting MariaDB) from the XI Forever Offline folder at
# run time. They aren't part of this build, so the standard-library modules they use must be bundled here.
KIT_STDLIB = [
    "base64", "ctypes", "datetime", "decimal", "filecmp", "hashlib", "importlib", "io", "json", "math", "ntpath",
    "pathlib", "runpy", "secrets", "shutil", "signal", "socket", "struct", "subprocess", "tarfile", "tempfile",
    "urllib", "urllib.request", "urllib.parse", "urllib.error", "winreg", "zipfile", "ssl", "http.client", "hmac",
    "uuid", "glob", "csv", "string", "threading", "queue", "platform", "getpass", "stat", "ipaddress", "email",
    "html", "textwrap", "traceback", "copy", "fnmatch", "locale", "codecs", "gzip", "bz2", "lzma", "configparser",
]

a = Analysis(
    [os.path.join(ROOT, "run_app.py")],
    pathex=[ROOT],
    # ingame: the in-game add-on's two halves, which the app's "In-game add-on" tab installs (they sit in _internal,
    # so the self-updater brings new ones with each release)
    datas=[(os.path.join(ROOT, "xifedit", "static"), os.path.join("xifedit", "static")),
           (os.path.join(ROOT, "ingame", "server", "xifedit.lua"), os.path.join("ingame", "server")),
           (os.path.join(ROOT, "ingame", "addon", "xifedit"), os.path.join("ingame", "addon", "xifedit"))],
    hiddenimports=KIT_STDLIB + ["pymysql"],
    excludes=["tkinter", "unittest", "pydoc"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [],
    exclude_binaries=True,
    name="XIForeverCharEditor",
    console=False,
    upx=False,
    version=os.path.join(SPECPATH, "version_info.txt"),
)
coll = COLLECT(exe, a.binaries, a.datas, name="XIForeverCharEditor", upx=False)
