# Appamāda · product and architecture blueprint

[Step-by-step implementation runbook](IMPLEMENTATION.md)

The first release gives readers and listeners three ways into the same Burmese and English Dhamma library. Someone can find a teacher, open a book or talk, save it for a journey, then reopen it in airplane mode at the page or time they left. Both interface languages ship on all platforms. Bookmarks, downloads and progress belong to the current device or browser profile. Browsing requires no account.

## Three public repositories

| Proposed repo | Owns | Platform plan |
| --- | --- | --- |
| dhamma-download-web | Browser app, Firebase configuration, catalog publishing and versioned contract fixtures | [Web blueprint](README.md) |
| dhamma-download-ios | Native iPhone and iPad app, tests and App Store delivery | [iOS blueprint](https://github.com/socheek-del/dhamma-download-ios#readme) |
| dhamma-download-android | Native phone, tablet and foldable app, tests and Google Play delivery | [Android blueprint](https://github.com/socheek-del/dhamma-download-android#readme) |

Each client pins a compatible contract version and runs the same published sample records through its own decoder. App releases can ship independently. Firebase Hosting serves the new web app and small catalog files. The existing URLs serve the books and recordings on all three platforms. The initial web deployment can use a Firebase hostname while the owner selects the production domain.

## How people find and return to content

| Destination | Primary action | What a returning user sees |
| --- | --- | --- |
| Browse | Choose a teacher, series, topic or format. Preserve the original series order. | Continue reading or listening, followed by the catalog |
| Search | Search titles, teacher names and aliases. Filter by content language and format independently of the interface language. | Previous query and position when returning from a detail page |
| Item | Read a PDF or play audio or video. Select a part or an available format. | Progress, download state, source attribution and a clear primary action |
| Library | Open Downloads, Bookmarks or In progress. | Locally available items first when offline, including teacher and series context |

On first use, follow the supported system language, with English as the proposed fallback. A persistent language setting changes labels without filtering content. Preserve original titles and names, use reviewed Burmese translations for controls, and store a separate normalized search form. Where legacy text appears, keep the source spelling and have a Burmese reader review the Unicode rendering and aliases. Test Myanmar line breaks, tall glyphs, mixed-script titles and Pāli diacritics.

## Source catalog and Firebase

The original indexes distinguish language and format. The homepage also lists Abhidhamma and links to courses and live broadcasts. Plan catalog coverage across every public section of the original site, including books, recorded talks, multipart collections, Abhidhamma, news, useful links, courses and live broadcasts. Preserve navigable source links for experiences hosted by the original site. Record every coverage exception. The website describes tens of thousands of recordings, so the import should work from an owner-supplied index if available, otherwise from incremental, rate-limited reads of approved catalog pages. [Original catalog](https://www.dhammadownload.com/) · [Books](https://www.dhammadownload.com/eBook-English.htm) · [Audio](https://www.dhammadownload.com/AudioInEnglish.htm) · [Video](https://www.dhammadownload.com/VideoInEnglish.htm)

| Record | Fields and behavior |
| --- | --- |
| Teacher / collection | Stable ID, original and alternate names, language, ordered item IDs or paginated membership |
| Item | Stable ID, title, teacher IDs, collection and sequence, content language, topic, source page, ordered asset IDs |
| Asset | Stable ID, kind, rendition, original URL, active delivery URL, content revision, optional size, duration, page count, captions or transcript, verified client capabilities |
| Device library | Asset ID and revision, local file handle, byte count and transfer state. Store reading position as a zero-based page and optional relative offset, playback in milliseconds. A bookmark has its own ID, item and asset IDs, location, revision and optional label. |
| Catalog release | Schema version, release ID, locale search shards, immutable page URLs and checksums, previous good release |

Use Cloud Firestore for curated metadata and source mappings. Only the publisher identity writes catalog data. Publish versioned public JSON snapshots and compact search indexes to Firebase Hosting from the web repo. Clients fetch the manifest, then the needed shards, and retain the last valid snapshot. This bounds Firestore reads and gives all three apps the same ordering and search vocabulary. Device databases keep enough title, teacher and asset metadata to open a saved item after a cold offline launch.

Stage imports, resolve relative URLs against their source page, preserve original links and review ambiguous duplicates or unexpectedly large deletions. Match existing IDs through a maintained source mapping. Validate references, sequence order and schema before publishing. Upload immutable files before switching the current manifest. Keep the preceding release available for rollback and older supported clients. Keep publisher credentials in protected CI environments. Public clients need read access only to published snapshots.

A mirror move changes the delivery URL under the same asset ID and content revision. A different edition or recording gets a new revision. Keep a previously saved edition usable and identify it in the library. Offer an explicit update. Reuse a page bookmark only for a matching edition or a verified page mapping. Avoid resuming a partial transfer across different bytes.

## Offline and accessibility acceptance

1. Save a PDF, an audio track and a video. Show size when known, progress, cancel, retry and remove. Download to temporary storage and mark available only after validating completeness and committing the file. Resume when the server supplies a usable validator and byte ranges, otherwise restart safely.
2. Kill the app, switch to airplane mode and reopen each item from Library. Read and bookmark multiple pages, play and seek in each recording, then relaunch and verify position. Deleting a download reclaims its bytes and preserves bookmarks and history.
3. Interrupt a transfer with network loss, insufficient space and process termination. Reconcile partial files on restart. Distinguish queued, transferring, paused, failed and available. Announce meaningful changes once to assistive technology.
4. Complete discovery, download and resume with VoiceOver, TalkBack and keyboard where applicable. Label controls with name, action and state. Check focus after closing a reader, large type, contrast, reduced motion and Burmese announcements. Expose PDF text in reading order when present. Identify image-only scans and indicate caption or transcript availability for recordings. Track missing accessible source material for editorial follow-up.
5. Resize during each task. Keep the selected item, scroll position, active download and single playback session. Keep controls clear of hinges, safe areas and system bars.

## Delivery order and decision gates

| Stage | Evidence required to advance |
| --- | --- |
| Source feasibility | Sample both languages, multiple teachers, multipart series, a scan, text PDF, long audio and large video. Record redirects, HTTPS, headers, actual MIME and codecs, byte-range and CORS behavior, file sizes and achievable offline playback on each client. Coordinate corrected URLs, headers or an owner-approved replacement rendition for failing sources. |
| Vertical slice | One real item of each format completes search → detail → open → download → cold offline reopen on each platform. Demonstrate stable bookmarks after a URL-only migration. |
| Catalog rollout | Compare imported counts by language and format against source indexes, review duplicates and broken links, test lookup on a low-memory device and rehearse catalog rollback. |
| Release | Verify bilingual and accessibility acceptance, browser storage behavior, native CI builds, signed beta installs and a restore of the previous web release. Promote beta builds after review. |

Use standard GitHub-hosted Linux and macOS runners in the three public repositories. Cancel superseded checks, keep build artifacts briefly and reserve signed builds for release tags. GitHub's free standard-runner policy covers CI compute. Firebase usage, store memberships and source-host bandwidth have separate terms. Verify Firebase quotas against measured catalog traffic before launch. Existing app listing access, signing ownership, minimum OS/browser versions and the production hostname are release-planning decisions. [GitHub Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage) · [Firebase quotas and pricing](https://firebase.google.com/pricing)
