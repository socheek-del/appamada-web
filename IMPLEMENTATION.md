# Build order

1. Complete source discovery and persistent indexing using [the backend checklist](BACKEND-TODO.md).
2. Serve the catalog and PDF contract in [the blueprint](BLUEPRINT.md). Check one real book from each source language end to end.
3. Replace prototype navigation with [the book list](DESIGN-RESEARCH.md) on each platform. Integrate an embedded reader, private cache and explicit export.
4. Run the shared release acceptance journey and distribute a signed Android test APK through Firebase App Distribution. Capture the build ID and tester installation result.

## Web deployment

With the first buildable web client, add .github/workflows/deploy.yml following the [life deployment workflow](https://github.com/socheek-del/life/blob/main/.github/workflows/deploy.yml). Trigger on pushes to main and allow manual runs. The build job selects Node from .nvmrc, runs npm ci, npm test and npm run build, then uploads dist as a Pages artifact. A separate deploy job depends on the successful build and publishes that artifact to the github-pages environment. Use Pages deployment permissions and cancel superseded runs. Verify the published URL loads the book list from the configured API origin.
