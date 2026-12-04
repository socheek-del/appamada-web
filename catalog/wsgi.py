"""WSGI entry point for a production server."""

import os

from .api import CatalogApplication


application = CatalogApplication(os.getenv("APPAMADA_DATABASE_URL", os.getenv("APPAMADA_DB_PATH", "data/catalog.sqlite3")))
