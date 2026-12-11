# xif-char-editor packaging namespace.
# This makes the local `packaging/` a regular package so it is found before
# pip's `packaging` library on sys.path (pip's is a regular package too, but
# ours is at the repo root and wins when CWD is the repo root).
