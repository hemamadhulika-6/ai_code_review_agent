#!/usr/bin/env python3
"""Package the MV3 browser extension into a Chrome Web Store-ready zip archive."""
from __future__ import annotations

import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT_DIR = ROOT / "extension"
DIST_DIR = ROOT / "dist"

INCLUDED_FILES = [
    "manifest.json",
    "background.js",
    "content.js",
    "content.css",
    "options.html",
    "options.css",
    "options.js",
    "popup.html",
    "popup.css",
    "popup.js",
    "urlUtils.js",
    "icons/icon16.png",
    "icons/icon48.png",
    "icons/icon128.png",
]


def main() -> int:
    manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    out_zip = DIST_DIR / f"multi-agent-code-review-extension-v{version}.zip"

    missing = [rel for rel in INCLUDED_FILES if not (EXT_DIR / rel).is_file()]
    if missing:
        raise SystemExit(f"Missing required extension file(s): {', '.join(missing)}")

    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in INCLUDED_FILES:
            zf.write(EXT_DIR / rel, arcname=rel)

    print(f"Packaged {len(INCLUDED_FILES)} files -> {out_zip}")
    print(f"Size: {out_zip.stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
