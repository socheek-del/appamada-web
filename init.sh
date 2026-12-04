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
    evidence = feature.get("evidence", [])
    if not isinstance(evidence, list) or any(not isinstance(item, str) or not item.strip() for item in evidence):
        raise SystemExit(f"Invalid evidence for feature: {key}")
    if feature["passes"] and not evidence:
        raise SystemExit(f"A completed feature needs evidence: {key}")
    ids.add(key)
if not ids:
    raise SystemExit("Expected at least one planned feature")
print(f"Feature backlog verified ({len(ids)} features)")
PYTHON
python3 -m unittest discover -s tests -v
npm test
npm run build
uv sync --directory cloudflare --locked --group dev --python 3.13
(
    cd cloudflare
    if uv run pywrangler deploy --dry-run --config wrangler.jsonc > /tmp/appamada-cloudflare-dry-run.log 2>&1; then
        tail -n 8 /tmp/appamada-cloudflare-dry-run.log
    else
        cat /tmp/appamada-cloudflare-dry-run.log
        exit 1
    fi
)
