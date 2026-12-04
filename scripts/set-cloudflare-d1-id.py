#!/usr/bin/env python3
"""Set the D1 database ID in wrangler.jsonc from a provisioned database."""

from __future__ import annotations

import argparse
import re
import uuid
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("database_id", help="ID printed by `wrangler d1 create appamada-catalog`")
    args = parser.parse_args()
    database_id = str(uuid.UUID(args.database_id))
    config = Path(__file__).resolve().parents[1] / "cloudflare" / "wrangler.jsonc"
    text = config.read_text(encoding="utf-8")
    updated, count = re.subn(
        r'("database_id"\s*:\s*")[^"]+("\s*,?)',
        rf'\g<1>{database_id}\g<2>',
        text,
        count=1,
    )
    if count != 1:
        raise SystemExit("Expected exactly one database_id in wrangler.jsonc")
    config.write_text(updated, encoding="utf-8")
    print(f"Configured D1 database ID in {config.name}.")


if __name__ == "__main__":
    main()
