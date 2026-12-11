# bclist

JavaScript CLI for collecting your authenticated Bibliocommons checkout history without API access. Uses Playwright Chromium to sign in and scrape each history page. All saved item information comes from those pages; the crawler does not visit individual catalog records.

## Setup

Requires Node.js 22+.

```sh
pnpm install # or use `npm` if you want
pnpm exec playwright install chromium
cp .env.example .env
```

Set `BCLIST_SLUG` (for example `multcolib`) and `BCLIST_USERNAME` / `BCLIST_PASSWORD` in `.env` or your environment. Alternatively set `BCLIST_USERNAME_REF` / `BCLIST_PASSWORD_REF` to 1Password secret references. Direct credential variables also accept `op://` references.

```dotenv
BCLIST_SLUG=multcolib
BCLIST_USERNAME_REF="op://Personal/Public Library/username"
BCLIST_PASSWORD_REF="op://Personal/Public Library/password"
BCLIST_DELAY_MS=2000
```

1Password secret references require an installed, authenticated 1Password CLI. References support spaces, but names containing unsupported characters such as apostrophes (e.g. "Eric's Passwords") must use IDs instead. You can use Copy Secret Reference on the field in the desktop app to obtain the reference.

## Commands

```sh
pnpm start crawl     # scrape all checkout-history pages and save JSON
pnpm start login     # authenticate and save session only
pnpm start inspect   # open a headed browser with Playwright Inspector
pnpm lint            # ESLint checks for source, tests, and configuration
pnpm lint:fix        # apply automatic lint fixes
pnpm validate        # lint then test
```

Commands reuse saved browser state or sign in using the configured credentials when necessary. Login submits the form containing the password field and waits for the browser to leave the login page before opening history. Authentication state is saved only after the history screen is recognized.

Use `inspect` to sign in manually or inspect catalog markup. Resume execution in Playwright Inspector to save the session. Selectors live in `src/selectors.json` and may need adjustment for other libraries—I've only tested this on my local public library.

## Crawling

`BCLIST_DELAY_MS` defaults to 2000 milliseconds between navigation actions. History pages are fetched sequentially. HTTP errors stop the crawl without retries. Set `BCLIST_HEADLESS=false` to watch a normal run as it executes.

`BCLIST_MAX_PAGES` optionally limits a trial run. Otherwise, the crawler uses the pagination label (for example, `151 to 153 of 153 items`) to stop at the final page without requesting another. If the label cannot be parsed, it checks for an enabled next-page link or button. A recognized empty-history panel also stops pagination.

## Saved JSON

Output lives at `data/<slug>/history.json`; configure the root folder with `BCLIST_DATA_DIR`. The top-level metadata precedes a flat `items` array:

```json
{
  "schemaVersion": 2,
  "slug": "multcolib",
  "totalItems": 153,
  "totalPages": 4,
  "historyComplete": true,
  "scrapedAt": "2026-10-12T00:00:00.000Z",
  "items": []
}
```

`totalItems` counts saved checkout rows, including repeated checkouts of the same record. `totalPages` counts successfully scraped history pages. During a partial or limited crawl, these counts reflect only completed work and `historyComplete` is false.

Each item has `title`, `subtitle`, `creator`, `contentType`, `publishingYear`, `edition`, `returnedDate`, `itemUrl`, and `displayInfoPrimary`. Missing optional fields are null. Content type and publishing year are strings; a trailing four-digit year is separated from the primary display information, which is preserved.

Each completed page is checkpointed with a temporary file followed by rename. A new crawl starts at page 1 because pagination can shift as items are returned; the previous snapshot is replaced only after the first page is successfully extracted. Run one process per data directory.

Existing version 1 files are automatically converted to the flat structure when opened. Conversion preserves checkout rows, removes raw text and page wrappers, and discards previously hydrated item details. The next crawl refreshes fields using the current selectors.

## Diagnostics

Failures report the current step and error with resolved credentials redacted. After browser startup, failures also save `diagnostics.json` in the library data directory. This records selector matches and DOM structure without page text, form values, scripts, or cookies. A `MachPortRendezvousServer: Permission denied` launch failure means the macOS execution sandbox blocked Chromium before login.

`data/<slug>/session.json` contains reusable authentication state. Delete the session file to force a fresh login.

## To do

Hydrate checkout records with more detailed metadata. Scraping data off of every item page seems slightly problematic even if done slowly. I wonder if a project like [BookReconciler](https://github.com/Post45-Data-Collective/BookReconciler/tree/main
) would be better.
