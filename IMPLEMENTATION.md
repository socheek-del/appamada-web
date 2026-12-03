# Appamāda implementation runbook

Read this alongside the [architecture and feature acceptance criteria](BLUEPRINT.md). This is the shared execution plan for all three repositories. Follow the [parallel work and handoff protocol](COORDINATION.md) from the start. The platform README in each repo gives its delivery sequence.

## 0. Establish the product and the working rules

- Render **Appamāda** using the precomposed ā in display names, navigation, installed labels, web manifest, store metadata and screenshots. Use lowercase ASCII appamada for new machine identifiers where available. Confirm production bundle IDs and package names with the owner before locking them.
- Credit **Dhamma Download** in About and on applicable collection or item details. Use “Source: Dhamma Download” with the item’s source page and provide the site homepage in About. Translate the surrounding label for Burmese and retain the source name. Use source branding only in attribution and original editorial material. Verify web metadata, native launcher labels, accessibility labels and store drafts.
- Ship Burmese and English interface strings. Use reviewed translations and independently filter content language. Device storage owns downloads, bookmarks and resume state. Keep guest access for all library functions.
- Treat full public source coverage as the planning assumption. Include site navigation and content links, even where the right experience is an external link. Preserve the owner-approved original media URLs and audit them. Keep renditions and delivery hosts replaceable through catalog data.
- For each step, save its evidence in the responsible repo or PR. Record completed acceptance tests, unresolved inputs, and the next runnable step. If a dependency is missing, use checked-in synthetic fixtures for development and continue independent work. Credentials, unavailable media, and human device checks remain explicit pending release evidence. Keep fixtures out of production data. Keep secrets and signing materials out of all three public repositories.
- Work in reviewable slices. Each slice ends with automated tests for the changed contract or user journey, or a recorded manual check where automation cannot validate the experience. Use standard GitHub-hosted runners. Native agents build and test via CI. Beta testers use distributed builds.

## Design research · Web, iOS and Android

- Use the **Mobbin MCP** to research user-facing design decisions before finalizing a screen or flow. Start with the Mobbin best-practices skill and follow the search or redesign skill that applies. Research one concrete decision at a time, such as browsing by teacher, PDF bookmark navigation, background playback controls, download recovery or list/detail on an expanded screen.
- In the design issue or PR, record the question, platform, relevant Mobbin links, the observed patterns and the Appamāda decision. Where evidence is thin, record the search and the remaining uncertainty. Adapt patterns to the platform guidance, Burmese and English content, screen-reader behavior and supported window sizes. Use Appamāda’s own visual design.
- Share findings across workstreams so agents can reuse the research. Review cross-platform differences against the shared user journey and platform conventions.
- If Mobbin is unavailable, log the reason and the design decision awaiting research in the pending integration list. Continue implementation with fixtures, platform primitives and reversible provisional layouts. Revisit the decision when access returns and attach the Mobbin evidence before design sign-off.

## 1. Inventory the full source · Web leads

1. Begin at the public home page. Inventory each menu, second-level index, teacher and series page, news and reference section, language variant and externally hosted experience. Record source URL, parent, original title, language, discovery route, canonical target, link type and status. Preserve ordering. Ask for an owner export if available and reconcile it with the published navigation.
2. Classify records as playable media, readable PDF, internal catalog section or external destination. Include courses, live broadcasts and external resources as discoverable links. Treat external streaming embeds as external destinations unless an approved offline-capable asset is supplied. Preserve the original URL and the final redirect destination separately.
3. Survey representative Burmese and English items across formats. For each, record HTTPS redirects, response MIME, actual format and codec, content length when available, a small ranged response, validators, CORS on the target web origin, and captions or transcript availability. Use bounded samples and avoid loading complete large files for transport reconnaissance.
4. Record every discovered record as included, mapped duplicate, intentionally external, or unresolved. For unresolved records distinguish unavailable URL, unsupported format, incomplete metadata and pending owner review. Record per-section counts and example URLs. Keep a baseline snapshot for regression comparison. Review unexpected removal or count drops before publication.
5. Collect fixtures for nested series, legacy Burmese, long strings, scan and text PDFs, MP3, MP4, a redirected URL, failed CORS, missing metadata, and a source URL change. Use synthetic or redistribution-approved bytes. Confirm full source coverage through the inventory reconciliation before launch.

## 2. Freeze contract v1 · Web publishes, mobile verifies

1. Draft machine-readable schemas and example manifests for catalog release, section, teacher, collection, item, asset, and external destination. Include stable opaque IDs, language, original labels, normalized aliases, attribution URL, sort key and ordering. External destinations have their own link target and never appear as downloadable assets.
2. Define asset identity independently from delivery. Persist original URL, active delivery URL, type, revision and optional technical metadata. An identical replacement keeps revision. A changed payload gets a new revision. Record verification status for direct streaming, readable bytes and resumable transfer. Treat absent size, time, captions or page count as unknown.
3. Manifest declares schema version, release ID and immutable shard URLs with digests. Clients reject unsupported schema versions and incomplete snapshots while keeping the last good catalog. Define directory listing pagination, maximum shard size after measurement, error behavior, and fallback to bundled fixtures in development. Use UTF-8 bytes and shared Unicode fixtures. Define how language and format filters combine with search.
4. Keep durable source-to-ID mappings and explicit aliases. Test re-import, moved content, changed edition, collision and missing optional fields. Pin a fixture commit in both mobile repos. All three decoders must pass the same expected output before using real catalogs.
5. Define local storage migrations for the initial install and an in-place upgrade. Key media state by asset and revision. Store PDF page index and relative offset, media resume milliseconds, and user bookmarks as independent entries. Use deterministic resume behavior when a revision changes and retain available old editions.

## 3. Build catalog publishing and environments · Web

Track implementation against the [backend backlog](BACKEND-TODO.md), starting with the source inventory and fixture contract.

1. Create local fixture mode, a staging Firebase environment, and production configuration. CI can validate everything with fixtures while project ownership or billing is pending. Establish Firestore metadata collections, indexes needed for publisher jobs, and access rules limiting writes and unpublished data to trusted publisher/admin identities. Public clients read published files.
2. Implement import as an explicit dry run followed by a reviewed apply. Add throttling, restart checkpoints, redirect and host validation, source encoding handling, link normalization, duplicate review and projected diffs. Preserve curated edits across imports. Protect catalog endpoints from user-controlled network fetches and render source fields as text.
3. Generate public immutable catalog shards and search indexes from the approved snapshot. Index Unicode-normalized titles, teachers and alias forms. Have a Burmese reviewer evaluate exact, partial, alternate-spelling and mixed-script queries. Measure cold load, memory and update cost on a low-memory client before selecting shard sizes.
4. Publish a staging release first. Verify checksums, completeness, language/format counts and compatibility with the previous app version. Publish immutable files before the manifest points at them. Retain the previous release and rehearse restoring it. Cache versioned objects long-term and revalidate the current manifest.
5. Keep app deploy and catalog publish separately triggerable. Verify current and previous catalog files survive both workflows. Review quota and expected traffic using measured manifest and shard sizes before production.

## 4. Build the same vertical slice on three clients · Start in parallel

Start the shell, local storage, reader, playback and download slices immediately. Use provisional fixtures until the shared contract lands, then pin and verify it before claiming compatibility.

1. Create the app shell and localization infrastructure. Implement Browse, Search, item detail and Library and preserve selection on back navigation or resize. Include loading, empty, offline and error states in both languages. Respect system text size, contrast, reduced motion and screen-reader focus.
2. Decode a seeded catalog and show the attribution link. Open one text PDF, one audio track and one video from the same fixtures. Confirm the reader can search available text, jump to pages, zoom, place multiple bookmarks and resume independently of bookmarks. Treat a scan as a page image and communicate text availability.
3. Build the single media session per app. Enable play/pause, seeking, duration, saved resume, captions when supplied and per-platform media controls. Test switching items, interruption and reopening, including offline.
4. Implement transfer lifecycle. Queue, reserve or check space, save partially, resume if the validator still matches, verify completion, commit the file, then mark available. Reconcile interrupted transfers at startup. Test cancellation and storage loss. Prefer a committed local copy when available. Keep metadata and bookmarks after removing a file.
5. Gate the slice on online open, download, cold offline launch and seek/resume for each format. Repeat with approved original URLs before claiming source compatibility. Check offset restoration and unchanged bookmarks after a URL-only move. Keep a failing original URL in the inventory with its remediation. Continue development on fixtures and passing content.

## 5. Expand the catalog and test failure paths · All clients

- Surface teachers, series, Abhidhamma, content languages and all inventoried public sections. Preserve deep links and navigation from a series part to its parent. External entries announce where they open. Downloads and bookmarks remain discoverable even when a source item is withdrawn from the public catalog.
- Verify Burmese glyph shaping, line wrapping, diacritics, clipping and screen-reader speech with reviewed sample content. Exercise light/dark appearance, large text, keyboard where applicable, system back and layout transitions during playback and download.
- Run tests covering missing catalog, corrupted shard, incompatible schema, HTTP timeout, status 404, range failure, empty file, large asset, insufficient space, interrupted download, restart, deletion and re-download. Verify an older downloaded edition remains legible after a new catalog revision. Test media file recovery and a large PDF on the slowest supported device class.
- Record browser and device matrix results per platform. Owner-approved corrected headers, delivery URL or compatible rendition can resolve failing web origins. Confirm any changed URL serves authorized content. Review automated catalog totals and every unresolved source entry before launch.

## 6. Release and handoff · Per platform

1. Run required build, lint, tests, contract, locale and smoke checks on each PR. Use release tags and protected environments for signing, production deployment and store publishing. Give publishing identities minimum required permissions. Run release workflows against an immutable commit.
2. Compile the release evidence with the catalog release ID, app commit IDs, signed build IDs, QA matrix and open source exceptions. Confirm production hostname, access to Firebase, owner approval for alternate delivery, and store listing ownership where needed. Keep production promotion pending for external inputs that have not landed.
3. Deploy web staging and test direct deep links and cold offline reopen on all supported browsers. Distribute iOS TestFlight and Android internal builds, then run device-only checks. Confirm Appamāda labeling and verify attribution on installed builds.
4. Record rollback paths. Web restores the previous hosting release and compatible catalog manifest. Mobile halts phased rollout and ships a corrected build using compatible server data. Rehearse a catalog rollback before promotion and verify previously saved files and bookmarks afterward.
5. File evidence and hand off ownership of catalog refresh, broken links, source corrections and app updates. Each unresolved item needs an owner, reproduction, affected clients and clear completion condition.
