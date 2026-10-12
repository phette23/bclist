# bclist

JavaScript CLI for collecting your authenticated Bibliocommons checkout history without API access. Uses Playwright Chromium to sign in and scrape each history page. All saved item information comes from those pages; the crawler does not visit individual catalog records.

## Setup

Requires Node.js 22+ and pnpm.

```sh
pnpm install
pnpm exec playwright install chromium
cp .env.example .env
```

Set `BCLIST_SLUG` (for example `multcolib`) and `BCLIST_USERNAME` / `BCLIST_PASSWORD` in `.env` or your environment. Alternatively set `BCLIST_USERNAME_REF` / `BCLIST_PASSWORD_REF` to 1Password secret references. Direct credential variables also accept `op://` references. Existing environment variables override `.env`.

```dotenv
BCLIST_SLUG=multcolib
BCLIST_USERNAME_REF="op://Personal/Library/username"
BCLIST_PASSWORD_REF="op://Personal/Library/password"
BCLIST_DELAY_MS=2000
```

`op read` requires an installed, authenticated 1Password CLI. References support spaces, but names containing unsupported characters such as apostrophes must use IDs instead. Use Copy Secret Reference on the field in the 1Password desktop app to obtain the reference.

## Commands

```sh
pnpm start crawl     # scrape all checkout-history pages and save JSON
pnpm start login     # authenticate and save session only
pnpm start inspect   # open a headed browser with Playwright Inspector
pnpm lint            # ESLint checks for source, tests, and configuration
pnpm lint:fix        # apply automatic lint fixes
pnpm validate
```

Commands reuse saved browser state or sign in using the configured credentials when necessary. Login submits the form containing the password field and waits for the browser to leave the login page before opening history. Authentication state is saved only after the history screen is recognized.

Use `inspect` to sign in manually or inspect catalog markup. Resume execution in Playwright Inspector to save the session. Selectors live in `src/selectors.json` and may need adjustment for other library instances.

ESLint uses recommended JavaScript and Node.js rules, Node globals, and a no-semicolon rule. Additional checks require strict equality, flag shadowed and unused bindings, and catch suspicious promises, assignments, and loops. Browser globals are allowed in the modules containing Playwright page callbacks. `pnpm validate` runs lint and tests.

## Crawling

`BCLIST_DELAY_MS` defaults to 2000 milliseconds between completion of one explicit navigation and start of the next. History pages are fetched sequentially. This controls navigations, not browser subresource requests. HTTP errors stop the crawl without aggressive retries. Set `BCLIST_HEADLESS=false` to watch a normal run.

`BCLIST_MAX_PAGES` optionally limits a trial run. Otherwise the crawler uses the pagination label (for example, `151 to 153 of 153 items`) to stop at the final page without requesting another. If the label cannot be parsed, it checks for an enabled next-page link or button. A recognized empty-history panel also stops pagination. Repeated pages or missing rows without an empty-history panel cause an error.

## Saved JSON

Output lives at `.data/<slug>/history.json`; configure the root with `BCLIST_DATA_DIR`. The top-level metadata precedes a flat `items` array:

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

Each item has `title`, `subtitle`, `creator`, `contentType`, `publishingYear`, `edition`, `returnedDate`, `itemUrl`, and `displayInfoPrimary`. Missing optional fields are null. Titles use `.cp-title .title-content` to avoid duplicated accessibility text; subtitles are saved separately. Return dates come from `.returned-checkout-date .cp-short-formatted-date` and stay as displayed unless a `datetime` attribute is available. Content type and publishing year are strings; a trailing four-digit year is separated from the primary display information, which is also preserved. Raw row text and pagination details are not saved.

Each completed page is checkpointed with a temporary file followed by rename. A new crawl starts at page 1 because pagination can shift as items are returned; the previous snapshot is replaced only after the first page is successfully extracted. Run one process per data directory.

Existing version 1 files are automatically converted to the flat structure when opened. Conversion preserves checkout rows, removes raw text and page wrappers, and discards previously hydrated item details. The next crawl refreshes fields using the current selectors.

## Diagnostics

Failures report the current step and error with resolved credentials redacted. After browser startup, failures also save `diagnostics.json` in the library data directory. This records selector matches and DOM structure without page text, form values, scripts, or cookies. A `MachPortRendezvousServer: Permission denied` launch failure means the macOS execution sandbox blocked Chromium before login.

`.data/<slug>/session.json` contains reusable authentication state. Data, sessions, and credentials are ignored by Git, with restrictive permissions on files created by the app. Delete the session file to force a fresh login.

## To do

Additional item-page hydration is deferred. A future explicit command can enrich history with information unavailable on checkout pages, with configurable pacing and checkpoints. The current crawler makes no item-page requests.
