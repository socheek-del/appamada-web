# Appamāda

Appamāda is a bilingual English and Myanmar Dhamma library. It turns selected source material into a searchable catalogue while keeping reading progress, bookmarks, and saved files on the reader's device.

## Current release

The first release is a four-item sample from [Dhamma Download](https://www.dhammadownload.com/), with English and Myanmar audio and English books. Its source indexes link back to the original site. This is not a complete source inventory. The playback, cross-origin file access, and offline capabilities of the listed source files have not been verified from the deployed origin; the interface falls back to the source page when a file cannot be opened or saved.

The app currently includes:

- Browse, search, and filter views, with stable links to catalogue items, teachers, and the selected series.
- English and Myanmar interface labels, light and dark themes, and responsive phone navigation.
- A device-local library for bookmarks, reading and listening position, and downloaded files.
- An installable app shell and a stream-to-file download path on browsers that support the required storage APIs and allow access to the source file.

## Run locally

```sh
npm ci
npm run dev
```

`npm run typecheck` checks TypeScript. `npm run build` creates the static site in `dist/` and adds a `404.html` fallback so GitHub Pages can reopen deep links.

## Deploy

Pushing to `main` runs [the GitHub Pages workflow](.github/workflows/deploy.yml). It builds the site and publishes `dist/` with the custom domain `appamada.beanroti.com`.

The repository's Pages source is configured as **GitHub Actions**. The `public/CNAME` file is copied into the published artifact; the repository's Pages custom-domain setting and DNS record are separate configuration. For this subdomain, configure a DNS `CNAME` from `appamada.beanroti.com` to `socheek-del.github.io`, then enable HTTPS in Pages after DNS resolves. See GitHub's [custom domain setup](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site) and [HTTPS guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https).

## Project notes

- [Design research](DESIGN-RESEARCH.md) records the library-browsing reference used for the first interface.
- [BLUEPRINT.md](BLUEPRINT.md), [IMPLEMENTATION.md](IMPLEMENTATION.md), and [BACKEND-TODO.md](BACKEND-TODO.md) retain the broader catalog and backend plan. The current static release does not implement those future integrations.
