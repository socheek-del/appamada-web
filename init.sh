#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
python3 - <<'PYTHON'
import json
from pathlib import Path

for name in ("README.md", "AGENTS.md", "claude-progress.md"):
    if not Path(name).read_text().strip():
        raise SystemExit(f"Empty harness document: {name}")
features = json.loads(Path("feature_list.json").read_text())
ids = set()
for feature in features:
    key = feature["id"]
    if not key or key in ids or not feature["steps"] or type(feature["passes"]) is not bool:
        raise SystemExit(f"Invalid feature entry: {key}")
    ids.add(key)
if not ids:
    raise SystemExit("Expected at least one planned feature")
print(f"Blueprint baseline verified ({len(ids)} features)")
PYTHON
