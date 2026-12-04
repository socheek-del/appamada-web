# Catalog delivery sequence

1. Capture reproducible source-page fixtures from the English and Myanmar directories, a teacher page, a mixed page and a redirect. Include relative links, duplicate references, a multi-part title and one failed link.
2. Add database migrations for the four records and durable frontier in [the blueprint](BLUEPRINT.md). Run the same fixture crawl twice and interrupt a third. Compare IDs, counts and withdrawal status.
3. Run a full crawl. Save per-section counts, outstanding exceptions and last successful scan time. Resolve unsupported document hosts or report their effect on coverage.
4. Implement the three read endpoints. Exercise pagination across a concurrent publish, conditional and ranged PDF reads, missing assets and upstream failure. Publish example responses and a small test PDF for all clients.
5. Deploy the worker on a schedule and expose the API origin to clients. Verify catalog reads during an upstream outage and alert on stalled crawls or a sharp drop in indexed books.
