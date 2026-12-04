CREATE TABLE book_variants (
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    variant TEXT NOT NULL,
    PRIMARY KEY(book_id, variant)
);
CREATE INDEX book_variants_lookup ON book_variants(variant);
