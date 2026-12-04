CREATE TABLE pdf_candidates (
    run_id TEXT NOT NULL REFERENCES crawl_runs(id) ON DELETE CASCADE,
    source_page TEXT NOT NULL,
    url TEXT NOT NULL,
    original_label TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'unknown',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','verified','failed','blocked')),
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    asset_id TEXT REFERENCES assets(id),
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(run_id, source_page, url, original_label)
);
CREATE INDEX pdf_candidates_ready ON pdf_candidates(run_id, status, url);
