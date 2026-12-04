from __future__ import annotations

import argparse
import os
from wsgiref.simple_server import make_server

from .api import CatalogApplication


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve the Appamāda catalog API")
    parser.add_argument("--db", default=os.getenv("APPAMADA_DATABASE_URL", os.getenv("APPAMADA_DB_PATH", "data/catalog.sqlite3")))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    app = CatalogApplication(args.db)
    with make_server(args.host, args.port, app) as server:
        print(f"Appamāda catalog API listening on http://{args.host}:{args.port}")
        server.serve_forever()


if __name__ == "__main__":
    main()
