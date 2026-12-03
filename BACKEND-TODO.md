# Appamāda backend backlog

The web repository owns the backend. Backend agents can work independently of the React app. Cloud Firestore holds curated catalog records and source mappings. Firebase Hosting serves versioned catalog and search files to all three clients. Media requests go directly to the owner-approved URLs. Downloads, bookmarks and progress use device storage.

Use the [shared runbook](IMPLEMENTATION.md) for product requirements, catalog coverage and client acceptance. Check off a task in the PR that supplies its acceptance evidence. Start BE-01 and BE-02 in parallel. Use the [handoff protocol](COORDINATION.md) for upstream and downstream dependencies. Keep fixture-based work moving until project or publisher access is available.

## BE-01 · Build the source inventory

Depends on the public source and an approved host list for automated sampling.

- [ ] Walk public sections, language variants, teacher and series indexes, news, courses, live broadcasts and reference links. Capture original labels, parent, ordering, source page, target URL and content type.
- [ ] Classify every entry as a catalog item, external experience, mapped duplicate or unresolved. Preserve original and resolved URLs separately. Record source provenance suitable for item-level Dhamma Download credit.
- [ ] Build a repeatable baseline with counts by section, content language, format and status. Probe representative original HTTPS assets with bounded requests for MIME, range support, validators and cross-origin behavior. Record the date, requested origin and evidence for each tested capability.
- [ ] Publish the count report and exceptions. Carry unresolved entries into remediation with an owner and release impact.

Done when each public navigation branch has a recorded disposition and the report accounts for every item discovered. The full inventory and actual-host probes require live source access. Local development can use synthetic source pages.

## BE-02 · Publish the client contract and fixtures

Depends on the shared architecture. Use early BE-01 samples to check the first schema draft.

- [ ] Define manifest, section, teacher, collection, item, asset and external-destination schemas. Specify UTF-8, identifiers, asset revision behavior, omitted optional fields, ordering, language and attribution.
- [ ] Include Burmese and English titles, legacy-text normalization examples, multipart ordering, external links, a URL-only move and a changed edition. Document examples of a bad checksum and unsupported schema.
- [ ] Provide a fixture manifest with checksums and expected browse and search results. Keep test media synthetic or approved for redistribution. Give both mobile repos a commit or release reference to pin.
- [ ] Test that the old client contract can still use a release after compatible fields are added. Document the compatibility and retention policy for a breaking schema revision.

Done when all three clients can decode the shared fixtures and resolve the same IDs and source credit.

## BE-03 · Set up Firebase and publisher access

Depends on BE-02 for the initial data shape. Start with the emulator. Staging and production deployment require owner-controlled Firebase projects and credentials.

- [ ] Add Firebase configuration, Firestore rules, any required indexes, emulator seed instructions and tests. Document environment selection with explicit project IDs and validate the target in deploy jobs.
- [ ] Model teachers, collections, items, assets, stable source mappings and editorial overrides. Define where import runs and release manifests are recorded. Test an import against seeded data and a repeat run against existing records.
- [ ] Reject Firestore reads and writes through public client SDKs. Grant the catalog publisher the necessary server permissions through IAM. Confirm the hosted catalog remains anonymously readable and release previews avoid unpublished records. [Firestore rules testing and server IAM](https://firebase.google.com/docs/firestore/security/test-rules-emulator)
- [ ] Separate staging and production deploy jobs, credentials and targets. Run PR checks on fixtures and the emulator with permissions that cannot publish. Use protected production credentials for approved releases.

Done when an unprivileged client cannot access Firestore, the authorized publisher can update staging, and a public client can read the staged catalog through Hosting.

## BE-04 · Implement the catalog importer

Depends on the BE-01 baseline, BE-02 schemas and BE-03 emulator. Develop parsers against saved fixture pages.

- [ ] Add explicit dry-run and apply commands for owner exports or approved source pages. Bound concurrency, timeouts, page sizes and redirects. Validate destination hosts before each request. Track checkpoints and failed URLs.
- [ ] Normalize search forms while retaining original display text. Keep a persistent source-to-ID map and let reviewed aliases preserve IDs through URL changes. Detect likely duplicates for review. Preserve editorial overrides on apply.
- [ ] Generate counts and a diff of additions, updates, moves, duplicates and proposed removals. Require review before applying removal candidates. Never infer a deletion from a timed-out or failed section scan.
- [ ] Test a repeated run, partial failure and restart, concurrent apply protection, moved media, changed bytes and a previously curated field.

Done when applying the same reviewed input twice introduces zero new item IDs and the fixture set preserves overrides and order. Validate the first full run in staging against BE-01 counts.

## BE-05 · Generate, validate and publish releases

Depends on BE-02 and BE-03. Start the publisher from fixture records while BE-04 is underway.

- [ ] Generate immutable release directories and a manifest. Check schema validity, unique IDs, references, sizes and digests. Build search shards from titles, teachers and aliases, then check exact, partial and mixed-script queries against a reviewed query set.
- [ ] Keep the current manifest short-lived and versioned files cacheable. Serialize release promotions. Ensure the deployed artifact serves the complete new release and the retained previous files before clients can fetch a manifest pointing to the new version.
- [ ] Give app and catalog changes independent release triggers. Prove an app deploy retains catalog files and a catalog deploy retains the app shell and deep links. If both share a Hosting target, assemble a complete Hosting bundle for either deploy. Separate Hosting targets are an option if both deploy paths need independent rollback. [Firebase Hosting deploy targets](https://firebase.google.com/docs/hosting/multisites)
- [ ] Add staging smoke checks for the published manifest, status, headers, sample shards, public access and previous-release compatibility. Rehearse switching back to the prior catalog and verify the old clients can still load their pinned files.

Done when all three clients can load the new staging release and fall back gracefully after a bad manifest or missing shard, and a rollback leaves an existing offline library usable.

## BE-06 · Operate the production catalog

Depends on BE-04, BE-05 and successful client acceptance tests against staging. Requires production Firebase access and reviewed source coverage.

- [ ] Record a release ID, import evidence, validator results, coverage exceptions and rollback target on every promotion. Keep a named catalog owner and document source refresh and rollback commands.
- [ ] Document how to update a delivery URL without changing an asset ID or revision, how to register changed content under a new revision, and how to withdraw an unavailable or withdrawn entry from the public catalog.
- [ ] Track stale imports, broken links, catalog count changes and Hosting usage. Establish a refresh cadence and thresholds from the first measured imports and publishing costs.
- [ ] Test recovery from a failed run and document when an agent should pause a promotion and continue on fixture or staging work.

Done when the owner can run a refresh, inspect its proposed changes, publish a catalog release and restore the previous version using the documented steps.
