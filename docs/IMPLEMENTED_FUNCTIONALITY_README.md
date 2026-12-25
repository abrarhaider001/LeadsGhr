# Implemented functionality, problems, and fixes

Snapshot: 30 November 2026 (branch `feature/zillow-scraper`, commit `530c43e`).

This guide describes **only what LeadsGhr does today**. For each feature it explains:

- **What it does**: what the user sees and can do.
- **How it is implemented**: the flow step by step, with the files, IPC channels, local storage (SQLite tables, data-folder files), Supabase pieces, and preferences involved.
- **Problems we hit and how we fixed them**: a table of each problem, its cause, the fix, and the commit that fixed it (short hash; `git show <hash>` shows the change). "session" means the problem was found while working with the owner and is not described in a commit message. "not recorded" means the cause is not visible in the commit, code, or docs.

Which features are kept or proposed for removal is in [Feature implementation status](features/FEATURE_STATUS_README.md). Planned or unbuilt features are not described here.

Where everything lives:

| Part | Location | Data |
| --- | --- | --- |
| Desktop app (Electron main) | `apps/desktop/src/` | SQLite and files in `C:\LeadsGhr\data`; CSVs in `C:\LeadsGhr\exports` |
| Desktop screens | `packages/app/src/` | none directly; talks to Electron main through the preload bridge (`window.leadsGhrDesktop`) |
| Shared logic | `packages/schemas`, `packages/extract`, `packages/crawler`, `packages/license`, `packages/ui` | none |
| LeadsGhr Mailer, Tracker, Scraper, Zillow | `apps/mailer-extension`, `apps/extension`, `apps/scraper-extension`, `apps/zillow-extension` | each extension's `data` folder in `C:\LeadsGhr\extensions\<name>\data` (Tracker: Chrome storage) |
| Supabase | `supabase/migrations`, `supabase/functions` | license keys and activations; opaque tracking tokens and image-load counts only |

## Contents

1. **Lead discovery and crawling**: Local data folder and SQLite database; Niche Library and custom niches; New Search (choosing niches, states and locations); Google Maps scan; Optional Google Search business list source; Pipeline (create, run, resume, delete); Pipeline website crawl (persisted URL queue and workers); Email extraction (shared HTML functions); Email filtering before export; robots.txt, polite delays and challenge handling; Offline handling; Shared HTTP request path (adapter); Crawler test tab; Runs, Exports and CSV export / re-export; Leads page (legacy single-site scan)
2. **Email tools and the Gmail extensions**: Email Filtering; Email Validation; Email Spam Check; Email Templates (desktop); LeadsGhr Mailer (Gmail sending extension); LeadsGhr Tracker (Gmail open tracking) with Supabase; Extension packaging scripts
3. **LeadsGhr Scraper and Zillow Scraper**: LeadsGhr Scraper; Zillow Scraper location picker and coverage runs; LeadsGhr Zillow extension; Agent profiles and the Python script; Zillow results, jobs, preferences and CSV; Known limits (both tools)
4. **Platform, licensing, design system and dashboard**: License keys (access control); Installer, setup and uninstall windows, releases, and auto-update; Data folder `C:\LeadsGhr\data` and first-start migration; Splash screen and version display; Design tokens (one file for the whole look); Light and dark themes, fonts, display size, and font size; Growth logo (BrandLogo / BrandMark); Sidebar icons (duotone NavIcons) and navigation style; Preferences and import/export ("Set up in one click"); Profile page; Dashboard

## Part 1: Lead discovery and crawling

This part of LeadsGhr finds public businesses (Google Maps, and optionally Google Search's business list), visits their public websites to find email addresses, cleans those addresses, and saves everything on the user's own computer with CSV exports. Everything described here runs inside the Electron desktop app (`apps/desktop`) and the React screens in `packages/app`. Nothing about leads, websites or emails is sent to Supabase.

Evidence used: the source code as of commit `530c43e` (2026-11-30), `docs/crawler/CRAWLER_README.md`, `README.md`, the feature guides in `docs/features/`, and the git history (`git show` of each relevant commit). Problems are listed only when a commit, a doc, or a code comment records them.

### Local data folder and SQLite database

**What it does**
All of LeadsGhr's own data lives in one easy-to-find folder, `C:\LeadsGhr\data`: the SQLite database (`leadsghr.sqlite`), `preferences.json`, `search-criteria.json` (niche and location choices) and `profile.json`. CSV exports go to `C:\LeadsGhr\exports`. The folder survives uninstalling and reinstalling the app. The first time a version with this folder starts, it copies older data from the previous location automatically.

**How it is implemented**
1. `apps/desktop/src/paths.ts` defines the user-visible folders: `leadsGhrRoot()` is `C:\LeadsGhr` on Windows (system drive) or `Documents/LeadsGhr` elsewhere; `leadsGhrExportsDirectory()` → `exports`, `leadsGhrExtensionsDirectory()` → `extensions`, `leadsGhrSettingsDirectory()` → `settings`, and `leadsGhrDataDirectory()` → `data`. The environment variable `LEADSGHR_DATA_DIR` can point the data folder elsewhere (for example for performance tests).
2. `apps/desktop/src/data-folder.ts`: `prepareDataFolder()` is called first thing in `app.whenReady()` in `apps/desktop/src/main.ts`. It creates the data folder and copies the files in `DATA_FILES` (`leadsghr.sqlite` with its `-wal`/`-shm` files, `preferences.json`, `search-criteria.json`) from Electron's old user-data folder (`%APPDATA%\@leadsghr\desktop`). Rules: a file is copied only if the data folder does not have it yet; the database is copied only together with its WAL files and only if the data folder has no database; the old files are left in place as a backup. If the folder cannot be created, it falls back to the old location and logs a warning.
3. The profile is migrated differently: `packages/app/src/account-data.ts` `syncProfileFromDisk()` reads `profile.json` through `leadsghr:profile:load`; if the file does not exist yet, it writes the profile it had in browser `localStorage` (which stays as a fast start-up copy).
4. `main.ts` `localStore()` opens `leadsghr.sqlite` with better-sqlite3 and creates the adapters (`apps/desktop/src/adapters.ts` `createDesktopAdapters`), which turns on WAL mode and creates the legacy tables `leads`, `scan_runs` and `local_jobs`. `apps/desktop/src/crawl-runs.ts` creates the run tables (`crawl_runs`, `crawl_run_rows`, `crawl_exports`, `pipeline_email_filters`) and `apps/desktop/src/pipeline-pages.ts` creates `pipeline_pages`. All use `CREATE TABLE IF NOT EXISTS`; columns added later are added with `ALTER TABLE` after checking `PRAGMA table_info` (for example `crawl_exports.csv_bytes`, `crawl_runs.name`, `provider`, `kind`).
5. Preferences and search criteria are written through serialized promise chains (`preferencesWrite`, `criteriaWrite` in `main.ts`) so two quick saves never interleave, and are validated with Zod (`desktopPreferencesSchema`, `searchCriteriaSchema` in `packages/schemas/src/index.ts`); missing new fields fall back to `defaultDesktopPreferences`.
6. `scripts/clear-local-crawl-history.mjs` (`pnpm clear:crawl-history`, run with the app closed) backs up the database next to itself, then deletes run, queue, row, filter-audit and export-history records in one transaction, keeping preferences, search selections, leads and CSV files.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| CSV exports were hard to find. | Exports were saved under Electron's hidden user-data folder. | Added `paths.ts`; exports now go to `C:\LeadsGhr\exports` (Documents/LeadsGhr off Windows). Older exports keep their recorded paths. | `068aeb3` |
| The database, preferences and profile were hidden in `%APPDATA%` and lost on reinstall. | All data lived in Electron's user-data folder. | Data moved to `C:\LeadsGhr\data`; first start copies old files without overwriting, keeps old copies as a backup, and the profile moved from browser storage to `profile.json`. The history-clearing script was updated to find the new database. | `632692b` |
| There was no way to reset saved crawl history during development. | Not recorded. | Added the `clear:crawl-history` script with an automatic backup. | `0408652` |

### Niche Library and custom niches

**What it does**
The Niche Library page lets the user browse 35 bundled "niche packs" (for example HVAC contractors) grouped into categories, see each pack's search terms, related services, exclusion words and typical website phrases, and select one or more niches for a search. The user can add or remove terms, reset a pack to its bundled version, and add their own **custom niches** (several at once, separated by commas or new lines). A combined preview shows the merged, de-duplicated keyword set of all selected niches.

**How it is implemented**
1. Bundled data: `packages/app/data/niche-packs.json` (the packs) and `packages/app/data/niches.json` (the New Search choice list). The bundled files are never rewritten by user edits.
2. `packages/app/src/niche-library-data.ts`: `getNichePack(name, criteria)` returns the bundled pack (or, for a custom niche, a pack whose only search term is its name) with the user's edits applied; `updateNicheTerm()` records an added term as an addition and a removed bundled term as a removal; `compileNicheSelection()` builds the merged preview; `uniqueTerms()` de-duplicates case-insensitively.
3. `packages/app/src/niche-library-page.tsx` is the screen (category list, search, pack details, term chips, **Add custom niches** panel, **Delete custom niche** with a confirmation modal). Custom niches are limited to 500.
4. Everything the user chose is stored in `search-criteria.json` via `leadsghr:search-criteria:load` / `leadsghr:search-criteria:save` (validated by `searchCriteriaSchema`): `selectedNiches`, `customNiches`, `selectedStates`, `selectedLocations`, and `nicheKeywordEdits` per niche (`addedKeywords`, `removedKeywords`, `addedNegativeKeywords`, `removedNegativeKeywords`).
5. Preference `useNicheKeywords` (Settings → Preferences → Search, default off): when off, each selected niche name is searched once per location; when on, every distinct pack search term is searched per location and pack exclusion words filter out businesses whose names contain them (see `prepareSearches()` in `packages/app/src/search-results-page.tsx`).
6. Custom niches can also be added straight from New Search (`addNiches()` in `packages/app/src/search-setup-page.tsx`, same 500 limit), where they appear under the **Specialized Services** filter.

**Problems we hit and how we fixed them**

No fixes to the Niche Library are recorded in the git history. Documented limits (`docs/features/A1-Niche Library/FEATURES-A1-README.md`, `A2`): related services and website phrases are not searched or used for ranking; exclusion words only apply to business names in expanded mode; there is no synonym expansion or named saved profiles.

### New Search (choosing niches, states and locations)

**What it does**
New Search is a step-by-step screen: choose niches, choose U.S. states (with region filters), then choose locations inside those states (by searching, by page range or by number range). Starting the search opens the results page, which runs one search per niche term and location and shows businesses as they arrive in a table with a search box and a **Source** column. When the run ends, results are saved and a CSV is exported automatically. A **Send to LeadsGhr Scraper** option hands the same searches to the Chrome extension instead (covered in the Scraper documentation).

**How it is implemented**
1. `packages/app/src/search-setup-page.tsx` loads saved criteria with `leadsghr:search-criteria:load` and saves every change with `leadsghr:search-criteria:save`. Locations come from `packages/app/data/us-states-locations.json`; removing a state also removes its locations.
2. `packages/app/src/search-results-page.tsx` (`SearchResultsPage`): `prepareSearches(criteria, useNicheKeywords)` builds the list of `{ niche, term, place, query: "<term> in <place>" }`, skipping duplicate term/place pairs.
3. On start it creates a saved run with `leadsghr:crawl-runs:create` (kind `search`, provider `google-maps`), storing criteria, a copy of the preferences, the full search list and the state range in `crawl_runs`.
4. The search loop (`runQueue`) runs one location at a time: it calls `leadsghr:maps-scan:start` (returns a scan id), listens to `leadsghr:maps-scan:event` messages (`status`, `row`, `done`, `error`), and can stop a scan with `leadsghr:maps-scan:stop`. Only one Maps scan runs at a time in main (`activeMapsScan`).
5. Each incoming `row` is filtered by preferences (`showListingsWithoutWebsite`, the `include*` field switches, exclusion words), merged into the on-screen table by identity (Maps URL, else website, else name + address), and saved with `leadsghr:crawl-runs:row`.
6. After each location the position is saved with `leadsghr:crawl-runs:progress` (`crawl_runs.next_query_index`), so a stopped run can be resumed from the next search. There is a 1.5 s pause between locations.
7. At the end (`finishRun`) the run status is saved and `leadsghr:crawl-runs:export` writes the CSV.
8. Pause, Resume and Stop buttons set flags that the loop checks between and during searches.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| In development, starting a search or pipeline created two runs in the database. | React StrictMode runs page start-up effects twice in development, so `runQueue()` started twice. | Start `runQueue()` from a zero-delay timer and clear that timer in the cleanup, so the first (replayed) start is cancelled before it writes anything. | `a31a97a` |
| One failed location ended the whole run (`failed` for New Search, a silent `stopped` for Pipeline). | Any `error` outcome from a Maps scan broke out of the loop. | A failing location is retried once after 5 s and then skipped; the run continues. Only errors that affect every search stop it (Google challenge, robots.txt, Chrome missing, Maps turned off) or 3 failures in a row. The reason, or the list of skipped locations, is saved in `crawl_runs.error` and shown on the Pipeline page. | `00b3b90` |
| Long result lists were hard to scan; it was not visible where a business came from. | Not recorded. | Added a results search box (filters by name, website, phone, place, address, source, email) and a Source column. | `0961fa8` |

### Google Maps scan

**What it does**
For each search, LeadsGhr opens Google Chrome (visible or hidden, per preference) with a fresh, signed-out temporary profile, loads the Google Maps search, scrolls the list of places to the end, and reads each business's name, website, phone, address and Maps link. Results stream into the table as they are read. It stops on any Google check page (captcha or "unusual traffic").

**How it is implemented**
1. `apps/desktop/src/maps-scan.ts` `scanMaps(query, location, emit, signal, showChrome, sources, timing)`, started by the `leadsghr:maps-scan:start` handler in `main.ts` with preferences `showChromeDuringSearch`, `searchGoogleMaps`, `searchGooglePlaces` and the Search timing values.
2. It first checks `https://www.google.com/robots.txt` allows the Maps URL for the user agent `LeadsGhr/0.1 (public-data crawler)` (`checkRobots`).
3. `chromePath()` finds the installed Chrome. Chrome is spawned with a temporary `--user-data-dir` (`leadsghr-maps-*` in the temp folder), `--remote-debugging-port=0`, and flags that stop Chrome from slowing down background windows. The app reads `DevToolsActivePort`, then `connect()` attaches to the page with the Chrome DevTools Protocol (`Cdp` class).
4. Reading loop (up to 70 rounds, up to 200 places): every ~1.4 s it runs the `snapshot` script, which reads each `a.hfpxzc` place link and its card, plus whether Maps shows "You've reached the end of the list". New cards are sent as `row` events (`source: 'Maps'`).
5. Scrolling: the `feedPoint` script finds the result list and LeadsGhr sends real mouse-wheel events (`Input.dispatchMouseEvent`, type `mouseWheel`) three times, with a script scroll as a backup. It stops at Maps' end-of-list message, or after 6 quiet rounds at the bottom.
6. Safety checks: Chrome stuck on `about:blank` → reopen the Maps URL once; a `chrome-error://` page → "network error" (treated as offline, see Offline handling); challenge text → stop; no cards and not on a Maps page → an error naming the page Google showed.
7. Clean-up: the DevTools connection is closed, Chrome is killed, and the temporary profile is deleted (only if it really is a `leadsghr-maps-` folder in the temp directory).

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Some searches returned nothing. | Chrome sometimes kept its new tab on `about:blank` and never loaded the Maps address. | Detect `about:blank` after two rounds and navigate to the Maps URL once. | `00b3b90` |
| The "no listings" error did not say what went wrong. | The message did not include the page Google showed. | The error now names the host and path of the page (for example a different result view). | `00b3b90` |
| A dropped connection looked like a broken search. | Chrome shows its own `chrome-error://` page offline, which looked like an empty result. | Detect `chrome-error://` and report "Chrome could not load Google Maps (network error)" so the offline wait applies. | `d149ebd` |
| Maps searches silently missed listings. | The script-set scroll position did not always make Maps load the next batch, and the scan gave up after 3 quiet rounds (45 rounds max) while Maps was still loading. Hidden/background Chrome windows were also throttled. | Scroll with real mouse-wheel events, stop at Maps' own "end of the list" message, wait up to 6 quiet rounds, allow 70 rounds, and launch Chrome with background-throttling disabled. | `0961fa8` |

### Optional Google Search business list source

**What it does**
When **Show Google Search business listings** is turned on (Settings → Preferences → Search → Search sources; off by default), each location is also searched on Google Search's business list (the page that **More businesses** opens). Those businesses join the same table; a business found on both is one row with the source **Maps + Google Search**. Ads are skipped. Reading this page is an owner-approved exception to Google's robots.txt (AGENTS.md rule 5), so it is paced slowly and stops at any Google check page.

**How it is implemented**
1. Preference `searchGooglePlaces` (`packages/schemas/src/index.ts`); passed to `scanMaps` as `sources.googleSearch`.
2. After the Maps part, `scanMaps` navigates to `https://www.google.com/search?q=<query>&udm=local&hl=en` (or opens it directly if Maps is off).
3. Pacing from Settings → Preferences → Search → **Search timing** (`packages/schemas/src/search-timing.ts`, presets Careful / Normal / Faster / Custom, saved as `searchSpeed`, `searchPagesPerLocation`, `searchPagePauseMinSec`/`MaxSec`, `searchLocationPauseSec`, `searchBreakEvery`, `searchBreakMinutes`, …). Normal: up to 5 pages per location, a random 4–7 s pause between pages, at least 45 s between locations, and a 5-minute break every 10 locations. `clampSearchTiming()` stops values going below the polite minimums.
4. For each page, the `placesSnapshot` script reads `div.VkpGBb` cards (name, Website link, phone, address, a "Sponsored" flag). It waits until the page's first card changes after a page turn, then clicks the visible next-page arrow (`nextArrowPoint`) with mouse events.
5. Each Website button is an encoded Google redirect. `lookUpWebsite()` reads the redirect target (`adurl`/`q` parameter, or a `fetch` with `redirect: 'manual'` limited to 10 s), drops `utm_*` tracking parameters (`cleanWebsite`), and returns "try again later" instead of "no website" when Google refuses (429, 5xx, a redirect back to a Google page, or a time-out). The in-app search uses `resolveWebsite()`, which treats "try again later" as no website.
6. Matching: `found` remembers rows by normalized name and by website host; a match updates the existing row and its source via `combineSources()`; otherwise a new row is added with a Maps search link built from the name and address.
7. Stops: a `/sorry/` URL or challenge text ("unusual traffic", consent "before you continue to google") throws an error that stops the run.
8. Row sources are a fixed list `CRAWL_ROW_SOURCES` (`Maps`, `Google Search`, `Maps + Google Search`, each with an optional `+ website`); `combineSources()` / `withWebsiteSource()` merge them. `crawl-runs.ts` `saveRow` now combines the old and new source instead of overwriting it.
9. The `crawl_runs.provider` value `google` is used for runs imported from the LeadsGhr Scraper extension (`apps/desktop/src/scraper-bridge.ts`), which reads the same Google page in the user's own Chrome.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Fixed pacing could not be tuned. | Pages per location, page pauses and the 45 s gap were constants in `maps-scan.ts`. | Moved to the Search timing preferences with presets, limits and a longer break every N locations; included in settings export/import. | `5f7caf4` |
| A refused or failed website lookup was saved as "no website". | `resolveWebsite()` returned `''` for every failure. | New `lookUpWebsite()` returns a separate "retry" result for refusals and network errors; `saveRow` also no longer lets a later save without website/phone/address erase a known value. | `57bb776` |
| One stalled lookup held up all following lookups for minutes. | Google sometimes stalls a connection instead of answering, and the request had no time limit. | Each lookup gives up after 10 s (`WEBSITE_LOOKUP_TIMEOUT_MS`) and is treated like a refusal. | `a843e32` |

### Pipeline (create, run, resume, delete)

**What it does**
A Pipeline is a named, saved, resumable job that does everything in one go: finds businesses (the same Maps search loop as New Search), crawls each business's website for emails at the same time, filters the emails, and exports a CSV. The Pipeline page shows five steps (Find businesses, Build the URL queue, Crawl public pages, Filter emails, Export results), a list of earlier pipelines that can be **Resumed** or **Deleted**, and a drawer to create a new one (name, source, and which saved niche/state/location selections to reuse). When it finishes, the Pipeline Export page shows the CSV.

**How it is implemented**
1. Screens: `packages/app/src/pipeline-overview-page.tsx` (overview, resume list, create drawer), `pipeline-draft.ts` (`PipelineDraft` with `reuse` flags), `pipeline-timeline.tsx`, `pipeline-export-page.tsx`, and `search-setup-page.tsx` in pipeline mode for any selection not reused. The run itself is `SearchResultsPage` with `pipelineMode`.
2. `crawl-runs.ts` `createCrawlRunStore` stores runs: `crawl_runs` (id, name, provider, kind `pipeline`/`search`, criteria/preferences/searches JSON, state range, started/finished time, status, `next_query_index`, error), `crawl_run_rows` (one JSON payload per business, key = Maps URL, else website, else name|address), `crawl_exports`, `pipeline_email_filters`. Only `google-maps` and `google` providers are accepted.
3. IPC (`registerCrawlRunIpc`): `leadsghr:crawl-runs:create`, `:get`, `:list`, `:delete`, `:row`, `:progress`, `:filter-emails`, `:export`, `:exports`, `:reexport-snapshot`. Every handler checks the caller is an app window and validates input with Zod.
4. While searches run, every saved row with a website is queued for crawling with `leadsghr:pipeline-pages:enqueue`. `crawlWebsites()` calls `leadsghr:pipeline-pages:start` once, so website workers run alongside the searches (see next section).
5. Resume: `resumeCrawl()` in `packages/app/src/leads-ghr-app.tsx` loads the run with `:get` and reopens it at `next_query_index`; all saved rows with websites are re-queued (duplicates are ignored). On app start, any run still marked `running` becomes `stopped`.
6. Delete: allowed only for pipelines that are not running; removes pages, exports, filter audit, rows and the run in one transaction.
7. Finish: `finishRun()` waits for the website crawl, saves status, runs `:filter-emails`, reloads the filtered rows, then `:export`. A finished pipeline opens the Pipeline Export page.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Duplicate pipelines were created in development. | React StrictMode replayed the start effect. | Deferred start with a cancellable timer (see New Search). | `a31a97a` |
| A search update could wipe emails a parallel website crawl had just found. | `saveRow` replaced the whole row payload. | `saveRow` merges with the stored row: emails are united (capped at 1,000), `emailsScanned` is kept. | `0e2ec54` |
| One failed website or location stopped the whole pipeline. | The crawler aborted the process on the first page error; the search loop broke on the first failed location. | Pages are skipped individually and locations are retried once then skipped; the reason is saved in `crawl_runs.error` and shown on the Pipeline page. | `00b3b90` |

### Pipeline website crawl (persisted URL queue and workers)

**What it does**
For every business with a website, the Pipeline queues the homepage, finds the contact page and (optionally) other pages of the same site, fetches each page politely, and extracts emails, which are added to that business. The queue is saved in the database, so a paused or interrupted pipeline continues where it left off. A compact 20-row table shows recently finished pages, pages being worked on, and the next queued pages, with an email count and an eye button for details.

**How it is implemented**
1. `apps/desktop/src/pipeline-pages.ts` `registerPipelinePages()`. Table `pipeline_pages` (run_id, row_key, url, kind `Homepage`/`Contact page`/`Page`, status, emails_json, error, created_at, updated_at; primary key `(run_id, row_key, url)`). URLs lose `#fragments` and a trailing slash (`canonical`). Limits: 1,000 pages per business, 5,000 per run.
2. On start-up, pages left in `fetching`, `ready` or `crawling` are put back to `queued`.
3. `nextPage()` picks Contact page first, then Homepage, then other pages, oldest first. Status flow: `queued → fetching → ready → crawling → crawled` or `skipped`.
4. `process()` starts 1–8 workers (`crawlerConcurrentPages` from the preferences saved with the run). A worker with nothing to do waits 50 ms and checks again; workers exit only when the saved search position has reached the last search, the queue is empty and no page is in progress.
5. `prefetch()` checks robots.txt, waits its turn for that site, fetches the page (24 MB / 20 s limit), checks redirects and challenges (see robots and challenges section) and marks it `ready`.
6. `crawl()` runs `discoverPage()` on the HTML first and queues links immediately so other workers can start on them: a contact-like link from the homepage always; all same-site links when `crawlerContactOnly` is off. Then emails are taken with the run's `crawlerEmailSource` (`extractContacts` or `extractRenderedHtmlEmails`) plus form-recipient clues.
7. With `crawlerFetchMethod = browser`, `renderPage()` loads the page in a hidden, sandboxed `BrowserWindow` (own partition, no Node, cookies and Authorization headers removed, private-network requests blocked, navigation only within the same allowed site) and takes 8 scrolled snapshots. With **Direct HTTP**, a Homepage or Contact page with no email in its plain HTML is rendered once this way to catch addresses added by JavaScript.
8. Found emails are merged into the business row (`store.saveRow`, source gets `+ website`) and stored per page.
9. Events: `leadsghr:pipeline-pages:event` (status text + full page list), batched every 100 ms. Other channels: `:list`, `:start`, `:pause`. Only one pipeline website crawl can run at a time. The 20-row view is `packages/app/src/crawl-queue-window.ts` (`crawlQueueWindow`).

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Compressed pages produced no emails; large pages were cut off; some sites served different HTML to the crawler. | The HTTP adapter did not decode gzip/deflate/Brotli, allowed only 2 MB, and sent a crawler User-Agent. Business rows kept only 100 emails. | Decode compressed responses (with an output limit), allow 24 MB for Crawler/Pipeline pages, send the normal Electron browser User-Agent (robots checks still use the LeadsGhr agent), keep up to 1,000 emails. Direct HTTP mode added. | `9836872` |
| The crawl could finish early, missing pages. | The next page was chosen before the current page had discovered its contact link. | Look for the next page again after the current page is processed. | `0d7209d` |
| Pages were crawled one at a time; the queue table grew without limit. | Single prefetch/crawl loop. | Concurrent workers (1–8) with per-site spacing, and a bounded queue view. | `b6516e3` |
| The crawl waited for all searches, Email Hunter-style was ignored in Pipeline, and workers quit while searches were still adding websites. | Links were queued only after email extraction; email source was not passed to the Pipeline; workers stopped as soon as the queue was momentarily empty. | Queue links before extracting emails, apply the run's email source, keep workers alive until the saved search position reaches the end; batch UI events every 100 ms. | `0e2ec54` |
| One blocked or broken website stopped the whole Pipeline. | Any page error set a shared failure and aborted all workers ("crawl paused"). | Skip that page (or the whole site for challenges and unreadable robots.txt) and keep going. | `00b3b90` |
| Emails added by JavaScript were missed in Direct HTTP mode. | Direct HTTP reads only the server's HTML. | Homepage/contact pages with no email are rendered once in the hidden browser. | `d149ebd` |
| Rows showed "Maps + website" even for Google Search listings. | The crawler hard-coded the source. | Use `withWebsiteSource(row.source)`. | `0961fa8` |
| UI could get flooded with updates. | An event with the full page list was sent on every status change. | Batch events per run every 100 ms. | `0e2ec54` |

### Email extraction (shared HTML functions)

**What it does**
Finds email addresses in a page's HTML: in visible text and `mailto:` links ("Our behavior", default) or anywhere in the HTML including scripts and attributes ("Email Hunter-style"). It also finds public contact-form recipient hints, same-site links, phone numbers and social links. It reveals addresses hidden by Cloudflare's email protection and drops strings that only look like emails.

**How it is implemented**
1. `packages/extract/src/index.ts` (Cheerio only, no Node-only modules):
   - `extractContacts(html)`: removes `script/style/noscript`, reads text and `mailto:` links (case-insensitive, percent-decoded), parses `tel:` numbers with libphonenumber-js, collects social links.
   - `extractRenderedHtmlEmails(html)`: regex over the whole HTML, also decoding `%40` to `@`; drops asset-like matches and no-reply/mailer-daemon.
   - `decodeProtectedEmails(html)`: decodes `data-cfemail` and `/cdn-cgi/l/email-protection#...` (XOR with the first byte), used by both extractors.
   - `TRACKING_ADDRESS` drops Sentry/Wix error-reporting keys (`*.sentry.io`, `*.wixpress.com`).
   - `discoverPage(html, url)`: same-origin links (fragments stripped, asset files excluded) and form-recipient clues (`mailto:` form actions, certain `data-*` attributes, recipient-like inputs and inline-script assignments when a form exists).
2. Preferences: `crawlerEmailSource` (`leadsghr` / `email-hunter`), saved with each Pipeline run.
3. Tests: `packages/extract/tests/protected-emails.test.ts`.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Cloudflare-protected addresses were missed. | Cloudflare replaces the address with an encoded `data-cfemail` value or a `/cdn-cgi/l/email-protection#` link. | `decodeProtectedEmails()` decodes them before both extractors run; test added. | `d149ebd` |
| Encoded `mailto:` links (`%40`) and upper-case `MAILTO:` were missed. | Links were read as-is and matched case-sensitively. | Percent-decode `mailto:` values and match case-insensitively; Email Hunter-style decodes `%40`. | `d149ebd` |
| Fake "emails" such as Sentry keys from Wix pages were collected. | Error-reporting keys have an email-like shape. | Drop `sentry.io` / `wixpress.com` addresses in extraction and in the filter. | `d149ebd` |

### Email filtering before export

**What it does**
Before every automatic Pipeline CSV (complete or partial), each business's emails are cleaned: malformed, placeholder, disposable, no-reply, tracking-key and unknown-ending addresses are removed, duplicates and Gmail aliases are merged. Only kept addresses reach the saved rows and the CSV. This is a text check, not a mailbox check.

**How it is implemented**
1. `packages/quality/src/email-filter.ts` `filterEmails()` — the same rules as the Email Filtering page (`packages/app/src/email-filtering-data.ts` uses it too).
2. `crawl-runs.ts` `filterRunEmails(id)` (IPC `leadsghr:crawl-runs:filter-emails`), per business row in one transaction: combine the original addresses saved earlier in `pipeline_email_filters.original_emails_json` with the row's current emails, filter, write the kept list back into `crawl_run_rows.payload`, and store the originals plus rejected values with reasons in `pipeline_email_filters`. Filtering per business keeps an address that appears legitimately on several sites.
3. Called by `finishRun()` in `search-results-page.tsx` only in pipeline mode, before `:export`. The status line shows "N kept, M removed". The rejected-address audit is not shown in the UI yet.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Exports contained junk addresses. | No filtering step existed between crawling and CSV. | Added the shared filter, `pipeline_email_filters` audit and the filter step before export; rejected inputs are kept so a resumed run does not lose them. | `0d7209d` |
| Placeholders like `you@...`, `john.doe@...` and Sentry/Wix keys survived. | The placeholder list was short and tracking keys were not recognised. | Extended placeholder names, added tracking-domain and long-hex-key rules; tests added. | `d149ebd` |

### robots.txt, polite delays and challenge handling

**What it does**
LeadsGhr reads each site's robots.txt before fetching and obeys it, leaves at least 2 seconds between requests to the same site (or the site's own crawl delay if longer), and never tries to get past captchas or bot checks. Google Maps/Search challenges stop the search with the reason shown; a website that blocks or challenges is skipped while the rest of the Pipeline continues.

**How it is implemented**
1. User agent for robots rules: `LeadsGhr/0.1 (public-data crawler)` (the HTTP requests themselves use Electron's browser User-Agent).
2. Google: `checkRobots()` in `maps-scan.ts` (Maps). Google Search's business list is the documented exception and is paced by Search timing instead.
3. Pipeline (`pipeline-pages.ts` `prefetch`): robots policy cached per origin (`policies`); HTTP 200 parsed, 404 treated as "allow everything", any other status skips the whole site. `reserveFetch(origin, delay)` gives each request a slot at least `max(2000 ms, crawl-delay)` after the previous one. A redirect to another site skips the page; a redirect to another origin of the same site gets its own robots check. HTTP 401/403/429/503, challenge text (`CHALLENGE`) or a bot-check page title (`BOT_CHECK`: "One moment, please", "Just a moment...", "Attention Required", "Checking your browser", DDoS-Guard…) skip the site: that page and the business's other queued pages become `skipped` with the reason. Disallowed pages and non-HTML/non-200 pages are skipped individually. The rendered browser window applies the same checks.
4. Crawler tab (`crawler-test.ts`): same robots cache and 2-second spacing; a challenge or unreadable robots policy pauses the test.
5. Search loop (`STOPPING_SEARCH_ERROR` in `search-results-page.tsx`): challenge, robots, Chrome not installed, or Maps turned off stops the run with the reason saved.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| A single challenged site, cross-site redirect or unreadable robots.txt paused the whole Pipeline. | These errors were raised as "crawl paused" and aborted all workers. | Reworded as "site skipped"/"page skipped"; the site's queued pages are skipped and crawling continues. | `00b3b90` |
| Hosting/Cloudflare bot-check pages were treated as real pages. | They return HTTP 200 with no captcha words. | `BOT_CHECK` title detection skips the site with "Site shows a bot-check page instead of its content". | `d149ebd` |

### Offline handling

**What it does**
If the internet drops, searches and the website crawl pause instead of failing. The status line says *Paused: no internet connection… Resumes automatically at search N (place)* and the run continues by itself when the connection returns. Websites are not wrongly skipped during the outage, and nothing is exported because of it.

**How it is implemented**
1. Search loop (`search-results-page.tsx`): when a scan error matches `OFFLINE_SEARCH_ERROR` (ENOTFOUND, EAI_AGAIN, ECONNRESET, timeouts, "fetch failed", "network"…), it waits 15 s, then 30 s, then every 60 s and retries the same location, without using up that location's one retry and with no time limit. Pause and Stop still work.
2. `maps-scan.ts` turns Chrome's `chrome-error://` page into a "network error" so it matches the rule above.
3. Website crawl (`pipeline-pages.ts`): when a page fails with a `NETWORK_ERROR`, `online()` asks `https://www.google.com/generate_204`. If Google does not answer, the page goes back to `queued` ("Waiting for the internet connection") and the worker waits 15 s; if Google answers, the website itself is the problem and the page is skipped.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| A short outage stopped searches (after the per-location retry and the 3-in-a-row rule) and skipped every website being crawled. | Network errors were treated like any other failure. | Offline errors trigger an increasing wait and retry of the same location; the crawler checks whether Google answers and re-queues pages instead of skipping them. | `b96885a` |
| After 30 minutes offline the run still stopped; Chrome's offline page was not recognised. | A 30-minute limit was added in the first fix; `chrome-error://` was not checked. | Removed the time limit (waits indefinitely, shows minutes offline), and recognise `chrome-error://` as a network error. | `d149ebd` |

### Shared HTTP request path (adapter)

**What it does**
Every page, robots.txt and website fetch made by the desktop app goes through one guarded function that only allows public web addresses, follows a limited number of redirects, limits size and time, and decodes compressed pages.

**How it is implemented**
`apps/desktop/src/adapters.ts` `getPublic(url, { maxBytes, timeoutMs })` (exported as `desktopHttp`): only `http`/`https` without user names or passwords; DNS lookup and rejection of private, loopback, link-local and similar ranges (`publicIp`); the connection is pinned to the checked address (undici `Agent` with a custom `lookup`); at most 5 redirects, each re-checked; streamed body with a byte limit; gzip/deflate/Brotli decoded with an output limit; returns final URL, status, content type and text. Defaults: 2 MB / 15 s; Crawler and Pipeline pages 24 MB / 20 s; robots.txt 250 KB.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Compressed HTML was unreadable; big pages failed. | No decompression; 2 MB limit. | Decompression and per-caller limits (24 MB for pages). | `9836872` |
| A redirect error (such as "Too many redirects") showed up as an unhandled promise warning. | The redirect branch did `return getPublic(...)` without `await`, so the `finally` that closes the connection ran before the error could be caught by the caller. | Changed to `return await getPublic(...)`. | `9d8faaa` |

### Crawler test tab

**What it does**
The Crawler tab lets the user type one website address and watch LeadsGhr crawl it: homepage, contact page first, and (if contact-only is off) other same-site pages up to 1,000. It shows each page's status and emails, with a side panel per page, a live status line and a timer. Nothing is saved; leaving the page discards the results.

**How it is implemented**
1. Screen and temporary queue: `packages/app/src/crawler-page.tsx` (React memory, canonical URL keys to avoid duplicates, `MAX_CRAWLER_PAGES = 1000`, 1–8 workers via `crawlerConcurrentPages`, 20-row rolling table from `crawl-queue-window.ts`).
2. IPC in `apps/desktop/src/crawler-test.ts`: `leadsghr:crawler-test:prepare` (robots check + fetch) and `leadsghr:crawler-test:inspect` (fetch and, in browser mode, render in a hidden sandboxed window with 8 scroll snapshots). Handlers accept calls only from the app window.
3. The visible preview is an Electron `<webview>` allowed only for URLs in `approvedUrls`, with the `crawler-test-` partition, no preload, sandbox on, popups and other navigation blocked, permissions denied, cookies/Authorization removed, and private-network requests cancelled.
4. Extraction uses the same `discoverPage`, `extractContacts`, `extractRenderedHtmlEmails`.
5. Preferences: fetch method, email source, show webpage, contact-only, concurrent pages.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The Crawler could only handle one approved page at a time and crawled pages one by one. | A single `approvedUrl` and a sequential loop. | A set of approved URLs, cached robots policies, per-site 2 s spacing, cross-site redirect check, and parallel workers each with its own hidden render window. | `b6516e3` |
| Page details were hard to read in the table. | Not recorded. | Email details moved to a side panel. | `34c33b1` |
| The queue table grew long with a second scrollbar. | Not recorded. | Rolling 20-row window shared with the Pipeline, without an inner scrollbar. | `1f6422e` |

### Runs, Exports and CSV export / re-export

**What it does**
Every New Search and Pipeline run is saved. The **Runs** page lists them with status, progress, entry count and the latest CSV, with **Resume** and **Export** actions. The **Exports** page lists every CSV written; **Re-export** saves an exact copy of that earlier CSV again, even if the original file was deleted. New exports always use the current saved rows. CSV values that start with `=`, `+`, `-` or `@` are neutralised so spreadsheets do not run them as formulas.

**How it is implemented**
1. `packages/app/src/exports-page.tsx` (`ExportsPage`, used for both the Runs and Exports sidebar pages in `leads-ghr-app.tsx`); data from `leadsghr:crawl-runs:list` and `leadsghr:crawl-runs:exports`.
2. `crawl-runs.ts` `export(id, saveAs)`: builds the CSV with `crawlRowsToCsv()` (`packages/export`, columns Niche, Run date/time UTC, Business, Website URL, Phone, Location, Address, Maps URL, Source, Emails), file name `<first niche>[-plus-N]-<start stamp>-<id8>.csv` in `C:\LeadsGhr\exports` (or a Save dialog), and records it in `crawl_exports` with the CSV bytes in `csv_bytes`.
3. `reexportSnapshot(exportId)` (`leadsghr:crawl-runs:reexport-snapshot`): writes the stored `csv_bytes` (or the original file for very old records) to a location chosen in a Save dialog and records a new export entry.
4. Automatic exports happen in `finishRun()` when a search or pipeline completes or stops.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Exports were saved in a hidden folder. | Electron user-data path. | `C:\LeadsGhr\exports`. | `068aeb3` |

### Leads page (legacy single-site scan)

**What it does**
The **Leads** page lists leads saved by the older single-site scan, with a search box and a with/without-email filter. It is separate from Pipeline results.

**How it is implemented**
`leadsghr:leads` returns up to 500 rows from the `leads` table (`createDesktopAdapters().storage.listLeads`). They are created by `leadsghr:scan`, which runs `crawlPublicSite()` from `packages/crawler/src/index.ts` (robots check, up to six fixed paths such as `/contact` and `/about`, 2-second spacing, stops on 401/403/429/503 or challenge text) and records the attempt in `scan_runs`.

**Problems we hit and how we fixed them**

None recorded in the git history for this legacy path.

## Part 2: Email tools and the Gmail extensions

Scope: desktop Email Filtering, Email Validation, Email Spam Check, and Email Templates; the **LeadsGhr Mailer** Chrome extension (sending); the **LeadsGhr Tracker** Chrome extension (Gmail open tracking) with its Supabase function, tables, and Realtime; and the extension packaging scripts. Evidence comes from the code, the docs in `docs/`, and git history up to commit `530c43e` (2026-11-30). Short commit hashes are given in the tables.

### Email Filtering

**What it does**
Email Filtering cleans a list of addresses on the user's own computer. The user pastes addresses or imports an Excel (`.xlsx`) or CSV file, ticks the columns that hold emails, and selects **Start filtering**. The right panel shows the kept addresses and every removed one with its reason; the kept list can be copied or downloaded as CSV. The same rules run automatically on every Pipeline before its CSV export. This is a tidy-up of spelling and junk, not a check that the mailbox exists.

**How it is implemented**
1. Page: `packages/app/src/email-filtering-page.tsx`. Excel files are read in the browser side with `read-excel-file/browser`; CSV files with `parseCsv` in `packages/app/src/email-filtering-data.ts`, which guesses the separator (comma, semicolon, or tab) from the header row.
2. `detectEmailColumns` (same file) pre-selects columns whose header looks like "email"/"mail" or whose first 100 cells contain email-shaped text. `collectEmailInputs` gathers each address with its source (for example "Sheet1, row 7" or "Pasted text").
3. The rules live in one shared function, `filterEmails` in `packages/quality/src/email-filter.ts`. For each address it: trims `mailto:` and stray punctuation, lowercases it, then rejects (in order) malformed or over-long addresses, bad structure (`..`, local part over 64 characters), mail domains with extra text glued on (`gmail.comxyz`), error-reporting keys that look like emails (`*.sentry.io`, `*.wixpress.com`, long hex local parts), placeholders (`example.com`, `test@`, `you@`, `john.doe@`...), known disposable domains (`packages/quality/src/disposable-domains.ts`), and no-reply mailboxes. Unusual domain endings are held back "for manual review". Duplicates are removed, treating Gmail dot and plus aliases as the same address.
4. Pipeline use: after the website crawl (or when a run stops with partial results) Electron main (`apps/desktop/src/crawl-runs.ts`) runs `filterEmails` per business row, so an address that appears on two businesses' sites is kept for both. A local SQLite table `pipeline_email_filters` keeps each row's original inputs and rejected values with reasons, so a resumed run re-filters old and new addresses together. Only kept addresses reach saved rows and CSV files in `C:\LeadsGhr\exports`.
5. Nothing is sent anywhere; no IPC call is needed for the standalone page because filtering runs in the renderer.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The Email Filtering page and the Pipeline export used different cleanup rules, so CSV exports could contain junk the page would have removed. | The rules lived only in the page's data file. | Moved the rules into the shared `packages/quality/src/email-filter.ts`, used by both the page and the Pipeline, and added a filtering step (with an audit table) before every Pipeline CSV export. | `0d7209d` |
| Crawled "emails" that were really Sentry error-reporting keys (inside Wix pages) and placeholders such as `you@...` or `john.doe@...` reached exports. | The placeholder list was short and nothing recognised tracking keys that look like addresses. | Added a "tracking key, not a mailbox" rule (`sentry.io`, `wixpress.com`, 24+ hex-character local parts) and more placeholder names. | `d149ebd` |

### Email Validation

**What it does**
Email Validation checks whether addresses look deliverable **without sending any email**. The user pastes or imports up to 50,000 addresses and starts a run; results stream in as Valid, Risky, or Invalid with a confidence score, and clicking a row shows each individual check. Preferences → Email Validation lets the user switch each check on or off (Syntax, Domain, MX, SMTP, Disposable, Role-based, Catch-all) and set the "from" identity used when talking to mail servers. Results can be copied or exported as CSV, and **Retry soft** re-runs rows that timed out or were greylisted.

**How it is implemented**
1. Page: `packages/app/src/email-validation-page.tsx` with helpers in `packages/app/src/email-validation-data.ts` (`EMAIL_VERIFY_MAX = 50000`). It calls the preload bridge, which validates input with `emailVerifyRequestSchema` (Zod, `packages/schemas/src/index.ts`) and invokes IPC `leadsghr:email-verify:start`; `leadsghr:email-verify:stop` cancels; progress arrives on the event channel `leadsghr:email-verify:event`.
2. Electron main: `apps/desktop/src/email-verify.ts` (`registerEmailVerifyIpc`). Only one job runs at a time (a new start aborts the old one). A MAIL FROM address ending in `localhost`/`.invalid` is replaced by `verify@example.com`, and such an EHLO name by `verify.example.com`.
3. If SMTP is on, a **port 25 preflight** (`preflight` in `apps/desktop/src/email-verify/pipeline.ts`) tries to read a greeting from Gmail's and iCloud's mail servers. If neither answers, the run stops at once with "Port 25 is blocked on this network...". With SMTP off, the preflight is skipped.
4. DNS (`apps/desktop/src/email-verify/dns.ts`): MX records are looked up with the system resolver, falling back to the public resolvers 8.8.8.8 and 1.1.1.1; a "null MX" (domain says it takes no mail) is recognised; with no MX, an A record is used as a fallback host.
5. Disposable and role-based flags come from local lists in `packages/quality`.
6. SMTP (`apps/desktop/src/email-verify/smtp.ts`, class `SmtpConn`): addresses are grouped by their primary mail server; each group reuses one connection (8 addresses per session by default, only 3 for Google), upgrades to TLS (STARTTLS) when offered, pauses between connections (`paceMs`, default 400 ms plus jitter), and sends only `MAIL FROM`, `RCPT TO`, and `RSET` (never `DATA`). After 4 connection failures to a host, the remaining addresses there are marked timed-out/unreachable instead of hammering the server. A catch-all probe (random mailbox) runs once per domain; if it is accepted, the domain's addresses become Risky without more probes.
7. Status and score are computed in `packages/quality/src/email-verify/finalize.ts`. Status comes from the signals (syntax/domain/MX fail or SMTP rejected = Invalid; disposable, catch-all, mailbox full = Risky; SMTP accepted = Valid; soft outcomes such as provider-hidden, blocked, temporary, or skipped = Valid with the reason code kept). The score is then clamped into the status band (Valid 85-100, Risky 25-60, Invalid 0-20).
8. Cache (`apps/desktop/src/email-verify/cache.ts`): SQLite table `email_verify_cache` in the local database keeps results for **7 days**. Only Invalid results and **mailbox-proven** Valid results (SMTP accepted, all checks complete, confidence 85+, not catch-all or disposable) are cached; anything else is re-checked next time. Stale or incomplete rows are deleted when read.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| DNS lookups could fail on some PCs. | The local "stub" DNS resolver (often 127.0.0.1) refuses Node's direct DNS queries (code comment). | Retry MX/A lookups against public resolvers 8.8.8.8 and 1.1.1.1. | `5d80a1e` (kept in `085ee04`) |
| Runs were capped at 50 addresses with a fixed 1.2 s wait between checks, too slow and small for real lists. | First version checked one address at a time. | Rewrote validation as a parallel pipeline (parallel DNS, one connection per mail server, adjustable "parallel mail servers" 1-20) and raised the cap to 500. | `085ee04` |
| 500 was still too low for users' lists. | Cap in the schema and page. | Raised the cap to 5,000 in both `emailVerifyRequestSchema` and `EMAIL_VERIFY_MAX`. | `a12191b` |
| 5,000 was still too low for large exports. | Same cap. | Raised it again to 50,000 per run. | `2aa7158` |
| Mail servers rejected the probe sender. | The first version used a fixed sender `verify@leadsghr.invalid`; `.invalid` domains are unroutable, and servers refuse such a MAIL FROM (the classifier now reports "MAIL FROM rejected - set a routable address in Preferences"). | Made MAIL FROM and EHLO user preferences (default `verify@example.com` / `verify.example.com`), and silently replace any saved `localhost`/`.invalid` value with the default when preferences load and when a run starts. | `085ee04` |
| When port 25 is blocked (common on home and office networks), every address timed out one by one. | Outbound port 25 is blocked by many ISPs/networks. | Port 25 preflight before a run; stop immediately with a clear message. In `2aa7158` the preflight is skipped when the SMTP check is turned off, so users on blocked networks can still run DNS/syntax checks. | `085ee04`, `2aa7158` |
| Lists were split into a large "Unknown" bucket that users read as bad leads. | Soft SMTP outcomes (Outlook/Yahoo hiding mailboxes, policy blocks, greylisting) had their own Unknown status. | Unknown was removed: soft outcomes are labelled Valid with the reason/code kept; "Retry Unknown" became "Retry soft". | `2aa7158` |
| "Soft" Valid results could be cached for a week and never re-checked. | The cache accepted any Valid with high enough confidence. | Cache only mailbox-proven Valid rows (SMTP accepted); soft Valid rows are always re-checked. | `2aa7158` |
| Cached rows from the earlier format had no per-check data or score. | The cache table gained `confidence` and `checks_json` columns later. | Columns are added if missing, and rows with empty checks or no confidence are deleted on start; incomplete rows are dropped when read. | `085ee04` |
| Users could not choose which checks count toward the result. | All checks were always on. | Per-check switches in Preferences with dependencies enforced (Catch-all needs SMTP, SMTP needs MX, MX needs Domain) via `applyEmailVerifyChecksToPreferences`. | `2aa7158` |

Note: the root `README.md` (line 15) still says Email Validation uses an "Unknown" status and that Email Spam Check is a "navigation placeholder"; both are out of date compared with the code and `docs/features/D2-Email Verifier/FEATURES-D2-README.md`.

### Email Spam Check

**What it does**
Email Spam Check scores a draft's subject and body for spam-like wording on the user's computer. The user types a subject (up to 120 characters) and body (up to 10,000), optionally picks attachments (only their names and sizes are looked at), and selects **Check content** to see a 0-100 risk score (Low up to 20, Moderate up to 50, High above), the matched phrases with their positions, and the points each adds. **Suggest clearer wording** produces an editable, rule-based rewrite with a before/after score; **Apply to draft** copies it into the draft. Nothing is sent, saved, or uploaded.

**How it is implemented**
1. Page: `packages/app/src/email-spam-engine-page.tsx`; logic in `packages/app/src/spam-engine-data.ts`; rules in `packages/app/data/spam-rules.json` (543 phrases in four groups: urgency, financial claims, shady/phishing wording, overpromising). The original 160 phrases came from a user-provided `spam_engine_project.zip`; `scripts/expand-spam-rules.mjs` adds the extra phrase families and is safe to run again.
2. Scoring: longest phrases win so overlaps count once; subject matches weigh 1.5x. Extra checks: ALL CAPS words (minus an acronym list), repeated punctuation and currency signs, subjects over eight words, multiple links, URL shorteners, IP-address links, plain `http` links, and attachment sizes. Personalisation tags like `{{firstName}}` lower a nonzero score by 4 points.
3. Rewrite: swaps known phrases for catalogue alternatives, fixes capitals, trims repeated punctuation, keeps placeholders and all URLs unchanged. Phishing/credential-request phrases are flagged for manual review only, never rewritten.
4. It runs entirely in the renderer: no IPC, database, or Supabase.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| No problems are recorded for this feature. It arrived with the initial project, and later commits touching it (`2f501c9`, `2554c42`, `4687afb`) were page-header, formatting, and consistency changes. The guide documents design limits instead: it is a content heuristic, not a spam-folder probability, and does not look at sender reputation, SPF/DKIM/DMARC, or links' reputation. | not recorded | n/a | `3e11f91` |

### Email Templates (desktop)

**What it does**
The desktop **Email Templates** page lists saved email templates. **Add template** opens a side panel for a name, subject, and plain-text or HTML body with a live preview; each row has Edit, Preview, and Delete (Delete asks for confirmation). The templates are the same ones LeadsGhr Mailer uses, so a template saved on the desktop appears in the Mailer popup.

**How it is implemented**
1. Page: `packages/app/src/email-templates-page.tsx`. Preload methods call IPC `leadsghr:email-templates:list`, `leadsghr:email-templates:save` (input validated by `emailTemplateDraftSchema`), and `leadsghr:email-templates:delete`.
2. Main process: `apps/desktop/src/email-templates.ts`. The **only** store is the Mailer's file `C:\LeadsGhr\extensions\leadsghr-mailer\data\templates.json` (folder created if missing). All operations go through a single write queue (`enqueue`) so two saves cannot overwrite each other.
3. Rules: at most 200 templates (`EMAIL_TEMPLATE_LIMIT`), names must be unique (case-insensitive), and a template needs a name, subject, and body. Contracts and the Mailer file conversion (`emailTemplateToMailer`, `emailTemplatesFromMailerFile`) are in `packages/schemas/src/email-templates.ts`, with tests in `packages/schemas/tests/email-templates.test.ts`. The desktop also stores `format` (`plain` or `html`); the Mailer ignores it and decides from the body.
4. Migration: an older desktop copy at `C:\LeadsGhr\data\email-templates.json` is imported once, only when the Mailer file does not exist yet. An unreadable file produces "Saved templates could not be read." rather than being overwritten.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Templates could get out of step between the desktop and the Mailer, and a failed Mailer write still reported success. | The first version kept two files (`C:\LeadsGhr\data\email-templates.json` and the Mailer's `templates.json`), wrote both on save, and when they differed kept whichever was modified more recently; a failed Mailer write only logged a warning (`synced: false`). | Templates are now saved only in the Mailer's data file; the old desktop file is imported once when the Mailer file is missing; a failed write now raises an error the user sees. | `b13cbb9` (after `7cb6027`) |

### LeadsGhr Mailer (Gmail sending extension)

**What it does**
LeadsGhr Mailer is a separate Chrome extension that sends a saved template to a list of recipients through the user's own signed-in Gmail tab, one email at a time. In the toolbar popup the user picks a template, uploads a `.csv` or `.xlsx` recipient file, chooses a Start/End range and a 5-120 second delay, and selects **Send N emails**; progress shows "N of M sent" with Pause, Resume, and Stop. Templates can use placeholders such as `{{email}}` or any column name (`{{name}}`). It does not track opens and has no Supabase connection. The desktop **LeadsGhr Mailer** page explains it and saves the extension ZIP.

**How it is implemented**
1. Extension code: `apps/mailer-extension/` (Chrome Manifest V3). `src/popup.tsx` (popup), `src/settings.tsx` (settings page), `src/background.ts` (send queue), `src/gmail.ts` (Gmail content script), and modules in `src/email-sending/`: `csv.ts` and `recipients-file.ts` (read CSV/Excel up to 10 MB, find the email column by header or content, de-duplicate), `range.ts` (Start/End), `template.ts` (fill `{{field}}`; a body with no HTML tags is sent as plain text with its line breaks), `runner.ts` (queue), `compose.ts` (drives Gmail), `storage.ts`, `data-folder.ts`, `panel.tsx`, `preferences.tsx`.
2. Sending (`runner.ts`): finds an open Gmail tab (or fails with "Open Gmail in a Chrome tab before starting a send job"), injects the content script if needed, and uses Chrome alarms for the delays. `compose.ts` opens Compose, fills To, fills Subject and body, and clicks Send, waiting up to 20 s for each Gmail element. Two delay types (Preferences): **Wait between emails** (default) or **Spread across steps** (the delay is split over the four steps, timed from the first step so a slow step does not push the others). A failed send stops the run and shows the error.
3. Data storage, the important design rule: **saved templates and preferences are JSON files in the extension's own folder**, `C:\LeadsGhr\extensions\leadsghr-mailer\data\templates.json` and `preferences.json`, not in Chrome storage (which Chrome can clear).
   - Reading: pages and the background worker fetch `chrome-extension://<id>/data/<file>`; Chrome serves the unpacked folder directly, no permission needed.
   - Writing: extensions cannot write files, so the settings page's **Data folder** section asks the user once to choose that folder with the File System Access API (`showDirectoryPicker`). The folder handle is remembered in the extension's IndexedDB; Chrome may ask "Allow" again in a later session on the next save.
   - Safety check: `isExtensionDataFolder` writes a random token to `folder-check.txt` in the chosen folder and fetches it back through the extension URL; if it does not match, the folder is rejected ("That is not the LeadsGhr Mailer data folder").
   - After each write, the key `mailerDataChangedAt` in `chrome.storage.local` is bumped so open pages re-read the files.
   - Only short-lived state stays in `chrome.storage.local`: the running job (`sendingJob`), the send log (`sendingHistory`), and the popup's current inputs (`sendingDraft`). Recipients and message content never leave Chrome.
4. Moving older data: `migrateLegacyData` in `storage.ts` (run when the folder is first connected) copies templates and preferences that earlier builds kept in `chrome.storage.local` (`sendingTemplates`, `sendingPreferences`) into the data folder, only when no file exists yet, then removes them from Chrome storage.
5. Email images: templates show the Mailer logo from the public Supabase Storage bucket `assets` (folder `email-assets/`), created by `supabase/migrations/0004_assets_bucket.sql` (PNG/JPEG/GIF, 512 KB, public read, service-role upload). Gmail strips base64 images, so images must be hosted.
6. Desktop page: `packages/app/src/email-sending-page.tsx`; **Download extension ZIP** calls IPC `leadsghr:mailer:download-extension`, which saves the bundled `leadsghr-mailer.zip` (shipped in the installer through `apps/desktop/electron-builder.yml` `extraResources`) and shows an "Extension saved" dialog.
7. Licensing: the popup and settings page sit behind the shared license gate (`packages/license`); a build made with `LEADSGHR_MODE=local` skips it.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Saved templates and settings could be lost. | Earlier (pre-release) builds kept them in `chrome.storage.local` under `sendingTemplates`/`sendingPreferences`, which Chrome clears with site/extension data and which is tied to the extension ID. | Templates and preferences became files in the extension's `data` folder, read via the extension URL and written through a user-chosen folder (File System Access API); the old Chrome-storage values are copied into the folder once and then removed. Packaging never touches `data`. | `2bbc49c` |
| Users could pick the wrong folder when granting write access, and saves would go somewhere the extension never reads. | The folder picker allows any folder. | The chosen folder is verified by writing a token file and reading it back through the extension's own URL; any other folder is rejected with the correct path. | `2bbc49c` |
| Plain-text templates lost their line breaks in Gmail. | Not recorded in detail (the commit body lists "Plain-text template bodies keep their line breaks" as a feature). | A body with no HTML tags is converted line by line, keeping blank lines. | `2bbc49c` |
| Templates edited on the desktop and in the Mailer could diverge. | Two copies of the template list (see Email Templates). | Desktop writes the Mailer's `templates.json` directly; one file for both. | `b13cbb9` |
| Rebuilding the ZIP for the release failed on GitHub's Windows runners. | `Expand-Archive` errors on newer runners ("Cannot find an overload for ExtractToDirectory"). | See packaging section: new `scripts/expand-extension-zip.ps1`. | `2255d51` |

Known limit (from the guide): the Mailer drives Gmail's web page, so a Gmail layout change can break compose; the short delays work only because the extension is loaded unpacked (a Chrome Web Store build would be held to a 30-second minimum alarm).

### LeadsGhr Tracker (Gmail open tracking) with Supabase

**What it does**
LeadsGhr Tracker is a Chrome extension that tells the user when a sent Gmail email is opened. While tracking is on, each compose window shows "LeadsGhr tracking enabled" above Send; on Send, an invisible 1x1 image unique to that email is added. In Gmail's Sent list and inside conversations, a double tick shows the status: both grey (not tracked or not yet confirmed), first purple (sent with tracking), both purple (the image was loaded). Hovering the ticks shows a card with the recipient, when it was first opened, and the number of observed loads; Chrome shows a notification within seconds of an open, and emails with more than 5 opens get a **HOT** chip. The sender's own views, automatic fetches right after sending, and repeat fetches within a minute are not counted.

**How it is implemented**
1. Extension code: `apps/extension/` (MV3). `src/gmail.ts` (Gmail content script: compose line, pixel insertion, ticks, cards, own-view detection), `src/background.ts` (registration, refresh, notifications, Realtime socket, Gmail tab reloads), `src/offscreen.ts`, `src/popup.tsx` (switches **Track new emails** and **Open notifications**, overview, latest 5 emails), and a settings page holding the endpoint URL and registration key. Records (recipient, subject, send time, sending account, counts) are stored only in `chrome.storage.local` (`records`).
2. Sending a tracked email (`gmail.ts`): the compose area is the smallest element holding both a message body and a Send button (covers New message, pop-out, and inline replies). Recipients and Subject are read from a wider area that grows until it includes the Subject field or recipient chips, stopping at the compose dialog and never reaching a second draft. On Send: earlier LeadsGhr pixels in quoted text are removed, a random UUID is registered with the server, a 1x1 image `...?id=<uuid>&pixel=1` is inserted, the email is sent, and the pixel is then "armed". If registration fails, the line turns red and the email is **not** sent.
3. Server (Supabase): Edge Function `supabase/functions/mail-tracking/index.ts` (deployed without JWT check per `supabase/config.toml`; secret env var `MAIL_TRACKING_REGISTRATION_KEY`; automatic `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`). Requests:
   - `POST` with header `X-LeadsGhr-Key` registers a pixel; `POST ?id=..&arm=1` arms it after sending.
   - `GET ?id=..&pixel=1` (public, no key) calls `record_mail_pixel_load`, returns a transparent GIF with no-cache headers, and in the background broadcasts a Realtime message.
   - `GET ?id=..` (with key) returns count, first/last load, and the 50 most recent load times.
   - `GET ?realtime=1` (with key) returns the project URL, public anon key, and a topic name derived from a SHA-256 of the key (salt `leadsghr-mail-tracking:`, kept on purpose after the rename).
4. Tables: `public.mail_tracking_pixels` (`0002_mail_tracking.sql`: opaque id, load count, armed/first/last times) and `public.mail_tracking_events` (`0003_mail_tracking_events.sql`: one row per counted load, pixel id and time only). Row-level security is on and browser roles have no access; only the function's service role writes. The SQL function ignores loads before arming plus 3 seconds. No recipient, subject, IP address, or content is stored in Supabase.
5. Instant notifications: the background worker keeps a Supabase Realtime WebSocket open on that topic (heartbeat every 20 s keeps the MV3 worker alive; reconnects with backoff). A broadcast triggers a refresh 0.4 s later. If Realtime is down, a Chrome alarm polls every 30 s (Chrome's minimum).
6. Refresh and counting (`refresh` in `background.ts`): fetches counts for every sent record, then **re-reads the stored records before writing** so emails registered meanwhile are not overwritten. Loads are discounted (kept as `ownEvents`) when they are: within 30 s of the confirmed send (`AUTOMATIC_FETCH_WINDOW_MS`), within 15 s before to 45 s after the sender's own view (`OWN_VIEW_BEFORE_MS`/`OWN_VIEW_AFTER_MS`), or within 60 s of the previous counted load (`SAME_OPEN_MS`). Notifications fire only for the remaining new loads.
7. Sent-row matching (`gmail.ts`): a Sent row is a whole conversation dated by its newest message, so it shows the **latest** tracked email to that row's recipient with the same subject (ignoring `Re:`/`Fwd:`) up to the row's date; without a readable recipient, the tracked email sent closest to the row's date (within three minutes); each tracked email goes to at most one row. Inside a conversation, expanded messages are matched exactly by their pixel, collapsed ones by subject and time.
8. Gmail tab reloads: each Gmail script holds a port named `leadsghr-gmail`; when the extension is turned off, reloaded, or updated the tab reloads; on install/update/worker start the worker pings Gmail tabs and reloads those without a live script.
9. Licensing: tracking works only while `leadsghr.licenseActive` is set; the worker re-checks the license at browser start.
10. Desktop page: `packages/app/src/email-tracking-page.tsx` (guide in bento tiles); **Download extension ZIP** calls IPC `leadsghr:tracking:download-extension`, saving `leadsghr-tracker.zip` into `C:\LeadsGhr\extensions`.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| A tracked email registered while a refresh was running could be wiped from the list. | Refresh read the records, waited for the server, then wrote back its old copy. | Re-read the records just before writing and merge only the fetched counts. | `575ab85` |
| Background refresh could stop after Chrome restarted. | The refresh alarm was only created on install. | The alarm is ensured on every worker start and browser start (later set to 30 s as a fallback poll). | `575ab85`, `2d05d4f` |
| Tick colours did not clearly separate "sent with tracking" from "opened". | Single-colour states (light grey / grey / green). | Both ticks grey by default; first tick coloured on confirmed tracked send; both coloured on an observed load. | `23d220f` |
| Every Sent row with a repeated subject (e.g. several "test subject" emails) showed the newest email's ticks and count, even untracked rows. | Rows were matched to the first tracked message with the same subject. | Match by subject **and** the send time in the row's date tooltip (within 3 minutes), choosing the closest; ticks changed to brand purple; opening a card fetches fresh counts (at most every 20 s). | `9a68452` |
| Same-subject emails sent seconds apart to different people shared ticks. | Matching ignored the recipient and could give one tracked email to several rows. | Also match on the recipient address Gmail puts on the row, and give each tracked email to at most one row. | `cea90cf` |
| The sender opening their own email in Sent counted as an "open" and triggered notifications. | Gmail loads the tracking image through its proxy for the sender too, and the server cannot tell who loaded it. | Store the sending Gmail account with each email; when that account displays the email, record an "own view" and subtract server loads from 15 s before to 45 s after it. | `5454595` |
| Replies in a thread were not tracked separately, and conversations showed no per-message status. | Only the New message dialog was recognised as a compose area. | Any element holding a body and Send counts as a compose area; replies get their own pixel and record; ticks beside each of your messages in a conversation; `Re:`/`Fwd:` ignored when matching. | `32b2ecf` |
| Open alerts came only on the next poll (up to a minute). | Polling only. | Supabase Realtime broadcast from the function on every pixel request; worker keeps a socket open and refreshes 0.4 s after a message; 30 s poll as fallback. | `2d05d4f` |
| After turning the extension off/on or updating it, Gmail tabs kept stale controls or showed none until a manual refresh. | Content scripts of a removed extension stay in the page; new scripts are not injected into already-open tabs. | Gmail scripts watch a port and reload when the extension context disappears; the worker reloads Gmail tabs without a live script on install, update, and start. | `d47e657` |
| The untracked-row card told users to use a per-message toggle that no longer existed. | The compose toggle was replaced by a plain "tracking enabled" line in `a080227`. | Card wording updated to refer to the line and the popup's Tracking by default switch. | `446bc68` |
| Emails were sometimes sent **without tracking** silently. | A missing recipient or subject caused tracking to be skipped; Gmail's suggestion dropdown was also read as recipient chips. | Never skip tracking for unreadable fields: store `(unknown recipient)` / `(no subject)`; ignore the suggestion dropdown; recipient only narrows matches; console `[LeadsGhr]` logs per send. | `ba6641c` |
| Sends could still go untracked when Gmail's layout prevented inserting the compose line or finding the body. | Tracking depended on the compose line existing, and the compose area lookup had no fallback. | Tracking depends only on the Tracking by default setting; body lookup falls back to the compose dialog, then the only visible body; an "Email sent without tracking" notification explains any skip; each Gmail update pass runs in isolation so one error cannot stop the others. | `87bb3a4` |
| Tracked emails were saved as `(no subject)` / `(unknown recipient)` so Sent rows could not match them. | Real Gmail places Recipients and Subject above the body/Send block, outside the area being searched. | Read those fields from a wider area that grows until it includes the Subject field or chips, stopping at the dialog and never reaching a second draft. | `b234138` |
| "Opened" notifications appeared right after sending, before the recipient looked. | Gmail's Undo Send delay (up to 30 s) and delivery-time image fetches by Google or security scanners load the image. | Discount any load within 30 s of the confirmed send (on top of the server's 3 s guard). | `c24f3fe` |
| Opening a later reply counted as another open of the first email, and one open could count several times. | Replies quote earlier messages with their pixels; Gmail can fetch the image several times in one open (e.g. opening, then replying with the quote shown). | Strip earlier LeadsGhr pixels from the body (including quoted text) on send; fold loads within 60 s of a counted load into one open; add a HOT chip above 5 loads. | `ae9b3d9` |
| A Sent row kept showing the first email of a conversation even after a newer follow-up. | Matching picked the first tracked email. | Show the latest tracked email you sent in that conversation up to the row's date. | `fd9a6a9` |
| Migration `0003` could not change the database function's parameter name. | Postgres cannot rename an input parameter with `CREATE OR REPLACE`, and the function calls the RPC by name (code comment). | Kept the parameter name `pixel_id` and qualified references with the function name to avoid the clash with the column. | `575ab85` |
| Supabase tables lacked a uniform `id` column (project rule). | `license_activations` and `user_profile` had other keys. | Idempotent migration `0007_id_columns.sql` adds `id`; the tracking tables already had one. | `b3b4f55` |

Known limits (from the guide): counts are "observed image loads", not reads, because Gmail caches the image; scanners can cause false opens; a real open within the first 30 s, or near the sender's own view, is discounted; Gmail layout changes can break placement or matching.

### Extension packaging scripts

**What it does**
One command per extension builds it and puts both a ZIP and a ready-to-load folder side by side in `C:\LeadsGhr\extensions` (for example `leadsghr-mailer.zip` and `leadsghr-mailer\`). The owner loads the folder once with **Load unpacked** and afterwards only presses **Reload**; because the folder path never changes, Chrome keeps the same extension ID and its saved data.

**How it is implemented**
1. Commands: `pnpm build:extensions` builds all four; `build:extension` (Tracker), `build:mailer-extension`, `build:scraper-extension`, and `build:zillow-extension` build one. All run `scripts/package-extension.mjs <name>` (Node, Windows and Linux; it replaced the four PowerShell scripts and `expand-extension-zip.ps1` in December 2026).
2. Each script: builds the extension (Vite) into `dist`, checks `manifest.json` exists, compresses `dist` to the repository ZIP (`apps/mailer-extension/leadsghr-mailer.zip`, `apps/extension/leadsghr-tracker.zip`), copies it to `C:\LeadsGhr\extensions\`, empties the same-named folder **except its `data` folder**, and unpacks the ZIP there with `Expand-ExtensionZip` (`scripts/expand-extension-zip.ps1`). The Mailer script also makes sure `data\` exists.
3. `Expand-ExtensionZip` uses .NET `ZipFile` directly, refuses any ZIP entry that would land outside the target folder, and never overwrites an existing file under `data/`.
4. Local mode: if `LEADSGHR_MODE=local` in `.env` (read by `scripts/local-mode.mjs`), the build has no license check, so the ZIP goes to a temporary file and only `C:\LeadsGhr\extensions` is updated; the committed ZIP that ships to users stays untouched.
5. The desktop installer bundles the committed ZIPs (`apps/desktop/electron-builder.yml` `extraResources`), and the desktop paths come from `apps/desktop/src/paths.ts`.

**Problems we hit and how we fixed them**

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Users had to find and extract the ZIP themselves, and a different folder each time gave the extension a new ID and lost its data. | The build only produced a ZIP in the repository. | ZIP copied to `C:\LeadsGhr\extensions` (`068aeb3`); the Tracker script then extracts it into a fixed folder next to the ZIP (`42fd58c`); the Mailer script did so from the start, keeping `data` (`2bbc49c`). | `068aeb3`, `42fd58c`, `2bbc49c` |
| Release builds on GitHub Actions failed while packaging extensions. | `Expand-Archive` fails on newer GitHub Windows runners ("Cannot find an overload for ExtractToDirectory", per the script comment). | New `expand-extension-zip.ps1` unpacks with .NET `ZipFile`, blocks unsafe paths, and keeps existing `data/` files. | `2255d51` |
| A developer build without license checks could have replaced the ZIP that ships to users. | Local-mode builds wrote to the same repository ZIP. | In local mode the ZIP is written to a temp file; only `C:\LeadsGhr\extensions` is updated. | `331c94a` (renamed to `LEADSGHR_MODE` in `5676106`) |

## Part 3: LeadsGhr Scraper and Zillow Scraper

This part covers two discovery tools that do their browsing in the user's own Chrome through an extension, while the desktop app picks the work and shows the results:

- **LeadsGhr Scraper** reads Google Search's business list (the "More businesses" page).
- **Zillow Scraper** reads Zillow's public real estate agent directory, through the **LeadsGhr Zillow** extension, with a Python script that opens agent profiles.

Both use the same pattern. The desktop app writes a **job** into the extension's `data` folder (`C:\LeadsGhr\extensions\<extension>\data\jobs.json`). The extension runs it in Chrome and writes progress and results back into the same folder. The desktop app watches that folder and imports what is saved into local SQLite. Nothing found is sent to Supabase; Supabase is only used to check the license key.

Rule 5 of AGENTS.md normally means LeadsGhr obeys every site's `robots.txt`. The owner approved one exception on 24 November 2026: Google Search's business list page (`https://www.google.com/search?q=...&udm=local`) may be read even though Google's `robots.txt` disallows `/search`. It covers that page only. Zillow's `robots.txt` allows the agent directory and profile pages, and LeadsGhr checks it.

### LeadsGhr Scraper

#### What it does

- In **New Search**, the user picks a niche, a state, and locations as usual, then selects **Send to LeadsGhr Scraper** (next to **Search contractors**).
- In Chrome (ideally a separate profile that is not signed in to Google), the user clicks the **LeadsGhr Scraper** icon. The popup looks like LeadsGhr Mailer's. It has a **Job** dropdown listing the saved jobs (niche, state, number of locations, date sent), "Search n of m" with a progress bar and the time taken, counts (businesses, businesses with a website, ads skipped), a status line, **Start scraping** / **Pause** / **Resume scraping**, and a square **Stop** button.
- The settings page (the gear) has the **Data folder** card, a **Jobs** table (sent, searches done, status, businesses, remove button) and the picked job's **Locations** table (each location's search, status such as Waiting, Reading page n, Done, Paused here, Stopped by Google, and businesses found). The run happens on this page, so it must stay open.
- For each location the Scraper opens Google's business list in a new tab, moves down the list one business at a time like a person reading it, finds each business's website, saves it, loads more results until there are none left, and follows the next-page arrow up to the configured number of pages.
- If Google shows a captcha, consent page, or "unusual traffic" page, the Scraper saves what it has and stops with **Stopped by Google**. It never tries to get past the check. **Resume** later continues from that location.
- In the desktop app, the **LeadsGhr Scraper** page (sidebar, Extensions group) shows two bento tiles (what the Scraper does, how to install it), a **Download extension ZIP** button, and a **Jobs** table of every job with status, searches done, businesses, websites found and still being looked up, and **Open results**. **Scraper Results** shows the businesses in the same table as other searches (Source column says "Google Search"), with a search box, **Open data folder**, and **Export CSV**. The page header's `<` returns to New Search, or to LeadsGhr Scraper when the job was opened from the Jobs table.
- Timing is set in **Settings → Preferences → Search → Search timing** (Careful / Normal / Faster presets, or every pause individually). It also applies to the in-app Google Search business list source.

#### How it is implemented

1. **License slot.** The extension is product `scraper` in `LICENSE_PRODUCTS` (`packages/license/src/index.ts`) and `PRODUCTS` (`supabase/functions/license/index.ts`). Its first screen is the license-key screen; a `LEADSGHR_MODE=local` build skips it.
2. **Install.** `apps/desktop/src/main.ts` handles `leadsghr:scraper:download-extension`, which saves the bundled `leadsghr-scraper.zip` (shipped in the installer via `apps/desktop/electron-builder.yml`). From source, `pnpm build:scraper-extension` runs `scripts/package-scraper-extension.ps1`, which writes `C:\LeadsGhr\extensions\leadsghr-scraper.zip` and the extracted folder beside it, keeping its `data` folder. The user loads that folder with **Load unpacked**, then in the extension's settings chooses `C:\LeadsGhr\extensions\leadsghr-scraper\data` once (File System Access API, `apps/scraper-extension/src/data-folder.ts`).
3. **Sending a job (desktop).** `packages/app/src/search-setup-page.tsx` calls `leadsghr:scraper:send-job`. `apps/desktop/src/scraper-bridge.ts`:
   - checks the extension folder exists (otherwise explains how to build and load it),
   - validates the input with Zod (`createCrawlRunSchema`) and creates a normal search run in SQLite with provider `google`,
   - builds a job (`scraperJobSchema` in `packages/schemas/src/scraper.ts`): id, run id, niches, states, one search per location (`<niche> in <place>`), and `pacing` copied from the current Search timing preferences (`searchTimingFrom`), so later preference changes do not affect jobs already sent,
   - adds it to the front of `jobs.json` (newest first, at most 50, `SCRAPER_MAX_JOBS`) using write-to-temp-then-rename, and moves an older single `job.json` into the list.
4. **Running in Chrome (extension).**
   - `apps/scraper-extension/src/popup.tsx` is the summary and controls; `settings.tsx` hosts the run; `state.ts` keeps short-lived run state in `chrome.storage.local`; `background.ts` checks the license at browser start.
   - `src/engine.ts` runs one search at a time: opens a new tab in the settings page's window at the `udm=local` URL, injects `readPlacesPage()` (via `chrome.scripting`) to read name, phone, address, and the Website button link from both Google layouts (the compact list and photo cards), skipping ads.
   - It scrolls each card into view one by one, looks up the website, saves, and waits the **Pause on each listing**. At the end of what is loaded it scrolls or presses **More places** until no new businesses appear (at most `scrollRounds` loads per page), then follows the next-page arrow up to `pagesPerLocation` pages (at most 300 businesses).
   - **Website lookup inside Chrome:** the Website link is a `google.com/goto` redirect. The engine requests it from inside the Google tab (so it uses the profile's own cookies) and reads the redirect target with `chrome.webRequest.onHeadersReceived` (the `webRequest` permission) without opening the business's site. When Google answers with its own "redirect notice" page, the address is read from that page (`addressInPage`).
   - Challenge detection: the `CHALLENGE` pattern (captcha, unusual traffic, verify you are human, not a robot, "before you continue to Google") stops the run with state `blocked`.
   - After every business it writes `results/<jobId>/<n>.json`, and `progress/<jobId>.json` holds the current search and why it stopped (paused, stopped, blocked, finished). Removing a job writes its id into `jobs-removed.json`.
   - Pauses (Normal preset): 1.2 s per listing, 2.2 s before loading more (3 s after **More places**), 4–7 s between pages, at least 45 s between locations, and a 5-minute break every 10 locations. Lower limits in `SEARCH_TIMING_LIMITS` (`packages/schemas/src/search-timing.ts`) cannot be passed.
5. **Importing (desktop).** `scraper-bridge.ts`:
   - watches the data folder with `fs.watch` (recursive). A change under `results/` or `progress/` queues that job; a change to `jobs*.json` queues all jobs. After 300 ms it syncs and sends `leadsghr:scraper:changed` to open windows, so results show within about a second.
   - Fallbacks: Scraper Results also calls `leadsghr:scraper:sync` every 3 seconds, and every saved job is synced in the background every 20 seconds (so results arrive after a restart).
   - Only result files whose `updatedAt` changed are imported. Each business becomes a row of the run (id = a Google Maps search link for its name and address), with source "Google Search". A later save never erases a known website, phone, or address.
   - Websites the extension could not find are looked up by the desktop (`lookUpWebsite` in `apps/desktop/src/maps-scan.ts`), paced: at most 12 per sync, 1.2 s apart, each given up after 10 s, a 90-second pause when Google refuses, and a 30-second retry delay per link. A refused link stays "pending" and is never saved as "no website".
   - `leadsghr:scraper:list-jobs` summarises every job for the LeadsGhr Scraper page (refreshed every 5 seconds); `leadsghr:scraper:open-folder` opens the data folder.
6. **Data folder files** (`C:\LeadsGhr\extensions\leadsghr-scraper\data\`): `jobs.json` (desktop), `jobs-removed.json` (extension), `progress/<jobId>.json` (extension), `results/<jobId>/<n>.json` (extension). Older `job.json` / `progress.json` are still read. Formats are in `packages/schemas/src/scraper.ts`, tested by `packages/schemas/tests/scraper.test.ts`.
7. **SQLite.** No new tables: jobs reuse the normal search-run tables (`apps/desktop/src/crawl-runs.ts`), so the results table, Source column, search box, and CSV export work the same as for Google Maps.
8. **Screens.** `packages/app/src/scraper-extension-page.tsx` (download page, bento tiles, Jobs table) and `packages/app/src/scraper-results-page.tsx` (results). Sidebar icon: the R2 robot head (`packages/ui/src/nav-icons.tsx`, `brand-logo.tsx`), also used in the extension and on Settings → License.
9. **Related: in-app Google Search source** (commit `0961fa8`). With **Show Google Search business listings** on in Preferences, the desktop's own Chrome (`maps-scan.ts`) reads the same page after Google Maps for each location, using the same Search timing. The Scraper exists because a normal Chrome profile is less likely to be stopped than an automated one.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Saved results were not reliably replacing the earlier file | The first version wrote a `.tmp` file and then tried to move it into place, which Chrome's File System Access API does not reliably support | Write the file directly: Chrome already writes to a hidden copy and swaps it in only when the write closes, so the desktop never reads a half-written file | a2d43ae |
| Many businesses were missed on some searches | Google shows two layouts (compact list and larger photo cards); the reader only understood one, and it did not scroll for more results | Reader understands both layouts; scrolls to the bottom and presses **More places** until no new businesses load | a2d43ae |
| Searches interfered with each other in one tab | All searches reused one tab | Each search opens a new tab in the Scraper's window and closes it when done | a2d43ae |
| Only one job could be waiting at a time | A single `job.json` | A saved list of jobs (`jobs.json`, up to 50) with a picker in the popup and settings; each job keeps its own progress; old `job.json` is migrated | 6a200ac |
| Runs stopped with errors such as `InvalidStateError` | On Windows another program (the desktop app reading the file, antivirus, search indexer) briefly holds the file open, so the replace fails | Retry the save a few times; a failed save mid-location does not stop the run (the next save rewrites the whole file); only a failing last save stops it, with the reason shown | b5d5891 |
| Settings page did not show how long a job had run | The start time was not passed from the engine to the page | Engine sends `startedAt` with each update; the page shows elapsed time | d49bbb3 |
| Fixed pauses could not be tuned when Google pushed back | Delays were hard-coded | **Search timing** in Preferences → Search (presets plus every pause), saved with each job and included in settings export/import | 5f7caf4 |
| Many businesses ended up with no website, and lookups got refused | The desktop asked Google for many redirect links in a row and Google answered with its check page; a refused lookup was saved as "no website" | Lookups paced (12 per sync, 1.2 s apart, 90 s back-off) and retried later; a refusal is "try again", not "no website"; Jobs table added to open any job's results | 57bb776 |
| One stalled lookup held up every other lookup until the app restarted | Google sometimes stalls a connection instead of answering, and there was no time limit | Each lookup gives up after 10 seconds | a843e32 |
| Websites still slow to arrive, and the desktop only imported every few seconds | Lookups were done mostly by the desktop; the desktop polled | The extension reads the list one business at a time and finds each website inside Chrome (webRequest); the desktop watches the data folder and imports each saved business at once | 247e950 |
| Some businesses with a Website button were saved with no website | Sometimes Google answers with a "redirect notice" page instead of a redirect, and an empty answer was taken as final | Address read from the redirect notice page; an empty answer from the extension is looked up again by the desktop, since a Website button always points somewhere | dec32cd |
| Icon did not read well at small sizes | First icon (W1: gear with globe and green cursor) was busy | Replaced with the R2 robot head in the extension, sidebar, and License page | fdd2f6a, 404f534 |

### Zillow Scraper location picker and coverage runs

#### What it does

- **Zillow Scraper** (sidebar, Discovery tools, Zillow's house mark) has a **Start scraping** flow like New Search: choose **U.S. States**, then **Locations**.
- Locations are every incorporated city, town, village, borough and municipality, every census-designated place (CDP), every active town or township government that is not a Census place, and every ZIP code in the chosen states. Counties are not offered. The user can filter by type, search, and select all or single locations.
- Selecting **Start** saves the choice as a **coverage run**: each location starts as `pending` and later becomes `completed` (agents found, or "No agents listed") or `inaccessible` (with a reason). The page never claims full coverage unless every location was actually checked, and lists inaccessible locations as gaps.

#### How it is implemented

1. **Inventory.** `packages/app/data/us-coverage.json` is built by `node scripts/build-us-coverage.mjs <folder>` from public-domain US Census files (2024 Gazetteer files for counties, places and county subdivisions; 2020 ZCTA-to-county file). About 85,000 locations: 51 jurisdictions, 3,144 counties, 32,041 places, 16,157 towns/townships, 33,782 ZIP areas. Known gaps: PO-box-only ZIPs (no ZCTA), Puerto Rico and island areas, and ZIPs that cross a state line appear under each state.
2. **Picker.** `packages/app/src/zillow-coverage-picker.tsx` offers `PICKABLE_KINDS` (every kind in `ZILLOW_LOCATION_KINDS` except `county`), about 82,000 locations. Counties stay in the inventory file only.
3. **Starting a run.** `leadsghr:zillow-coverage:start` (`apps/desktop/src/zillow-coverage.ts`, input validated with `zillowCoverageStartSchema`) inserts one row in `zillow_coverage_runs` and one `pending` row per location in `zillow_coverage_items`, in one transaction. `leadsghr:zillow-coverage:latest` returns the newest run.
4. **Location address.** `zillowAgentDirectoryUrl` (`packages/schemas/src/zillow.ts`) builds `https://www.zillow.com/professionals/real-estate-agent-reviews/<name>-<state>/` for places and towns, or `.../<ZIP>/` for ZIPs. `zillowPlaceName` drops the Census type word ("Abbeville city" → `abbeville-al`, "Abanda CDP" → "Abanda", "Nashville-Davidson metropolitan government (balance)" → "Nashville-Davidson").
5. **robots.txt.** `apps/desktop/src/zillow.ts` reads Zillow's `robots.txt` once and reuses it for 24 hours (`ROBOTS_MAX_AGE_MS`); if it cannot be fetched and nothing is cached, the job is not sent. Every location's address is checked; a disallowed one is marked `inaccessible` with "Zillow robots.txt disallows this page".
6. **Outcome per location** (set when results are imported): `completed` with "N agents found; X agents read from Y results pages", `completed` with "No agents listed" for Zillow's "Sorry, we couldn't find anyone" page, or `inaccessible` when the page showed neither agents nor that message.
7. **Coverage wording.** `store.summary()` counts by state and by kind from what was recorded; `describeZillowCoverage` words it so coverage is never overstated.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| County locations never returned agents | Zillow's agent directory has no county results; every county page says "Sorry, we couldn't find anyone" | Counties removed from the picker (kept in the inventory file only) | cd354b0, 90c2cb7 |
| Place pages opened the wrong address | Census names include a type word ("Abbeville city", "Abanda CDP") that Zillow's addresses do not | `zillowPlaceName` drops the type word before building the slug | 203acd2 |
| Locations with no agents were treated as unfinished or failed | The "Sorry, we couldn't find anyone" page was not recognised | `classifyZillowResultsPage` returns `none`; the location is marked checked ("No agents listed") and skipped | 203acd2 |
| robots.txt was fetched on every run | No caching | Read once and reused for 24 hours; a cached copy is used if a later fetch fails | 203acd2 |

### LeadsGhr Zillow extension

#### What it does

- A Chrome extension (`apps/zillow-extension`) the user loads in a Chrome profile kept for this purpose. It runs the Zillow Scraper jobs the desktop app sends.
- Its popup is laid out like LeadsGhr Scraper's: a **Job** dropdown (newest first), "Location n of m" with the page and time, counts (agents, locations with agents, locations with no agents), the status line, **Start scraping** / **Pause** / **Resume scraping**, and **Stop**.
- Its page (the gear) shows the data folder, every job (pick one, or remove it from the list; the desktop keeps the agents), and the picked job's **Locations** table (each location's Zillow page, status: Waiting, Reading page n, Done, Paused here, Stopped by Zillow, and agents). The run happens on that page, which must stay open.
- For each location it opens the agent page, reads the agent cards, and pages through every results page. At Zillow's "Press & Hold" check page it saves what it has and stops with **Stopped by Zillow**. It never signs in, never fills in or submits anything, and never tries to pass the check.

#### How it is implemented

1. **Why an extension.** In testing on 26 November 2026, a Chrome controlled from the desktop app through DevTools was shown Zillow's Press & Hold (PerimeterX) page on the second results page every time, whether it clicked Next or opened `?page=2` directly. Plain HTTP requests got 403 even on page 1. The same steps from an extension in a normal Chrome profile went through pages 1–6 of Abbeville, AL with no check page. So browsing moved into the extension, and the desktop's own Zillow Chrome and its **Show Chrome while using Zillow** preference (`zillowShowChrome`) were removed (old settings files still import without it).
2. **License slot.** Product `zillow` in `LICENSE_PRODUCTS` and in the license Edge Function's `PRODUCTS`. No database change is needed; the Edge Function change goes live when pushed. Settings → License shows the Zillow slot with Zillow's house mark.
3. **Build and install.** `pnpm.cmd build:zillow-extension` runs `scripts/package-zillow-extension.ps1`, writing `C:\LeadsGhr\extensions\leadsghr-zillow.zip` and the extracted `C:\LeadsGhr\extensions\leadsghr-zillow\` (its `data` folder is kept). A production build also updates `apps/zillow-extension/leadsghr-zillow.zip`; a local-mode build does not. The user loads it with **Load unpacked** and chooses the `data` folder once on the extension's page. The app's page does not yet have a **Download extension ZIP** button.
4. **Manifest** (`apps/zillow-extension/public/manifest.json`): Manifest V3, permissions `storage`, `tabs`, `scripting`, host permission `https://www.zillow.com/*` only.
5. **Sending a job (desktop).** After the coverage run starts, the page calls `leadsghr:zillow:launch` with the run id (`zillowScrapeStartSchema`). `apps/desktop/src/zillow.ts` checks the extension folder exists, checks robots.txt (above), and adds a job to `jobs.json` (newest first, up to 50): id, run id, title ("AL, GA · 12 locations"), each pending location's index, key, label and agent page address, and `pacing` (page pause, location pause, profile mode, profile pause) copied from Preferences.
6. **Running a location** (`apps/zillow-extension/src/engine.ts`, `runJob`):
   - opens the location's address in a new tab of the page's window,
   - waits about 8 seconds (`SETTLE_MS`), then reads the page (again every 3 seconds, up to 4 tries, if still loading) by injecting a reader with `chrome.scripting.executeScript`,
   - classifies the page with `classifyZillowResultsPage`: `check` (press & hold, captcha, access denied, unusual traffic), `none` ("couldn't find anyone"), `agents`, or `unknown`,
   - for `agents`: reads the cards with `parseZillowAgentCard` (name, brokerage, team or single agent, rating, reviews, price range, sales in the last 12 months, sales in that location; the "Connect with a local agent" advert is skipped), saves at once, scrolls until Zillow's page numbers are visible, and if **Next page** is not disabled waits the **Pause between results pages** and opens `?page=N` by address. One search stops at 25 pages (Zillow repeats page 25, so 375 agents). When the full list says more were found, `zillowFollowUpUrls` continues that location with public name, price, specialty, and language searches and merges the new agents into the same result,
   - optionally reads agent profiles in the same tab (mode "In the extension, after each page"; see next section),
   - closes the tab, waits the **Pause between locations**, and moves on.
   - Each pause varies at random by up to a quarter either way, never below its lowest value (`zillowPauseMs`).
7. **Files** (`C:\LeadsGhr\extensions\leadsghr-zillow\data\`): `jobs.json` (desktop), `progress/<jobId>.json` (extension: location index and state running / waiting / paused / stopped / blocked / finished), `jobs-removed.json` (extension), `results/<jobId>/<index>.json` (extension: outcome agents / none / blocked / unknown, "N agents found", pages read, complete flag, agent cards, and profiles read). Schemas: `zillowJobSchema`, `zillowExtProgressSchema`, `zillowExtResultSchema` in `packages/schemas/src/zillow.ts`, tested in `packages/schemas/tests/zillow.test.ts`. Data-folder writes and `chrome.storage.local` state follow LeadsGhr Scraper (`src/data-folder.ts`, `src/state.ts`).
8. **Importing (desktop).** `zillow.ts` watches the data folder (300 ms debounce, plus a 20-second fallback timer) and imports every saved job, not only the newest. It only accepts results for locations of the job's own run, and only agent page addresses on `https://www.zillow.com/professionals/real-estate-agent-reviews/`. Progress is broadcast to the page as `leadsghr:zillow:status`.
9. **Look.** Styled like LeadsGhr Scraper (`src/parts.tsx`, `src/zillow.css`, design tokens only). Icon: Zillow's house mark in white on a brand-green tile (option Q15), generated by `scripts/regenerate-extension-icons.mjs`.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Zillow showed its Press & Hold check on the 2nd results page every time | Zillow's bot protection (PerimeterX) flags a Chrome driven through DevTools, whether clicking Next or opening `?page=2` | Browsing moved into the LeadsGhr Zillow extension in a normal Chrome profile, with jobs and results exchanged through its data folder; the check is never bypassed, the run stops with "Stopped by Zillow" | session, 90c2cb7 |
| Plain HTTP requests to Zillow returned 403 | Zillow blocks non-browser requests | Not used for pages; only `robots.txt` is fetched by the desktop | session, 90c2cb7 |
| Needed a predictable way to move through results pages | Clicking Zillow's Next button depends on the page's layout | Pages opened by address (`?page=N`) after scrolling the pager into view and checking that Next is not disabled (this alone did not avoid the check from the desktop's Chrome; the extension did) | 203acd2, 90c2cb7 |
| Design-token test did not check the new extension | The test's scan list did not include the new folder | `packages/ui/tests/tokens.test.mjs` scan list extended to `apps/zillow-extension/src` | 90c2cb7 |
| Extension looked different from LeadsGhr Scraper, and the app had no overview of jobs | First version had its own layout | Restyled like LeadsGhr Scraper with a new icon; a Jobs table added to the Zillow Scraper page | bfed74e |
| Installed copies (0.1.14) had the Zillow Scraper page but no way to get the extension; the page said to build it with pnpm | The release workflow built only the Tracker and Mailer ZIPs, and `electron-builder.yml` did not include `leadsghr-zillow.zip` (the Scraper ZIP shipped was the last committed copy) | The release builds all four extensions fresh and checks each ZIP; the installer bundles `leadsghr-zillow.zip`; **Install LeadsGhr Zillow** on the page unpacks it into `C:\LeadsGhr\extensions\leadsghr-zillow` keeping `data` (`pnpm build:extensions` builds all four locally) | fix/zillow-release-bundle |

### Agent profiles and the Python script

#### What it does

- Each agent's Zillow profile is opened once to read the summary block: name, team role, brokerage, rating and reviews, sales in the last 12 months, total sales, price range, average price, years of experience, the agent's and office's phone numbers, email, and office address.
- **Preferences → Zillow → Read agent profiles** offers two choices:
  - **With the Python script (batches)** (default, `python`): the desktop app runs a small Python script that opens a normal Chrome with a batch of profiles, reads them, closes Chrome, waits, and opens the next batch.
  - **In the extension, after each page** (`after-each-page`): LeadsGhr Zillow opens each results page's profiles one by one in its own tab before the next results page.
- **Read profiles** in the results view reads a run's unread profiles (always with the Python script); **Stop profiles** stops after the current batch.
- At Zillow's Press & Hold page on a profile, reading stops and the unread profiles stay queued. That Chrome is left open so the user can see it.
- Runs with LeadsGhr's own portable Python 3.14.10, shipped with the installer (the script uses only the standard library), so users install nothing.

#### How it is implemented

1. **The script.** `apps/zillow-extension/public/python/leadsghr_zillow_profiles.py` ships with the extension and is installed to `C:\LeadsGhr\extensions\leadsghr-zillow\python\`.
2. **Queueing** (`apps/desktop/src/zillow-profiles.ts`, `createZillowProfileWorkers`). When a job's profile mode is `python`, each imported results page queues that run's agents whose profile is not read yet (`store.pendingProfiles`, each profile once, skipping ones already read). `leadsghr:zillow:profiles:start` resumes after a stop or check and queues a run's unread profiles; `leadsghr:zillow:profiles:stop` asks the script to stop.
3. **Handing over a batch.** The app writes `%TEMP%\leadsghr-zillow-python\job.json` with the profile links and names, batch size (**Profile worker tabs**, 1–4, default 2; a saved 5–8 is read as 4), **Pause between profiles** (5–120 s, default 10), a 14-second load wait, whether Chrome is shown, the Chrome path, the Chrome profile folder `C:\LeadsGhr\data\chrome-python`, and the paths of `results.jsonl` and a `stop` file.
4. **Launching.** It runs `python -u leadsghr_zillow_profiles.py job.json` either in its own visible terminal window (`cmd /c start "LeadsGhr Zillow" python ...` with verbatim arguments) or hidden, per **Show the terminal that starts Chrome** (`zillowProfileShowTerminal`). **Show Chrome** (`zillowProfileShowChrome`) runs Chrome normally or headless.
5. **Per batch, the script:** checks for the `stop` file; starts Chrome with `--remote-debugging-port=9361`, the dedicated profile folder, and the batch's profile links on the command line (one tab each); waits ~14 s; lists tabs from Chrome's local DevTools address; for each tab runs one read through a minimal built-in WebSocket client (page text, plus `tel:`, `mailto:` and Google Maps links outside the page footer); writes one JSON line per profile to `results.jsonl`; closes Chrome (`taskkill`); waits the pause; next batch. At a check page ("access to this page has been denied" or "press & hold") it writes a `check` line and a `done` line with reason `check`, and leaves that Chrome open. Any error is written as a `done` line with reason `error`.
6. **Reading the results.** The app reads `results.jsonl` (named `results-<time>.jsonl` since each run got its own files) every second, turns each line into fields with `parseZillowProfile` (each value is on the line before its label; first `tel:` is the agent, second the office; the `mailto:` link is the email; the Google Maps link is the address), and saves it to `zillow_agents.profile_json`. If the script writes nothing for 10 minutes the app treats it as stopped. Unread profiles go back to the front of the queue. The state (idle, running, blocked, stopped) and message travel with `leadsghr:zillow:status`.
7. **Extension mode.** In `after-each-page`, `engine.ts` (`readProfiles`) waits the profile pause, opens `https://www.zillow.com/profile/<id>` in the same tab, waits about 6 seconds, reads it, and saves the profile into that location's result file. A profile is read once per job even if the agent appears in several locations; at a check page it stops, and **Resume** reads that location again, skipping profiles already read.
8. **Old values carried over.** `upgradeZillowProfileMode` maps old values: `desktop` and `off` → `python`; `after-location` → `after-each-page`. It is applied as a Zod `preprocess` in `desktopPreferencesSchema`, in `zillowTimingSchema` (jobs), and in `PREFERENCE_VALUE_UPGRADES` (settings files), so saved preferences are not reset. Jobs sent before profiles existed default to reading after each page, 10 s apart.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Opening profiles from the desktop app was flagged by Zillow's check | The app's own worker tabs, batches of 4 with Chrome restarted between, and a launch from a PowerShell terminal were all still recognised as automated | The owner found that a Python script launching a normal Chrome with a test profile and opening profiles in batches worked; the script ships with the extension and the desktop app runs it (tested 29 Nov 2026: Abbeville's profiles read 4 at a time with no check page) | session, eaf275c |
| Launching Chrome through `cmd start` hung | Quoting of the Chrome path and arguments broke when passed through `cmd` | The batch's command was written to a small `.ps1` script run with verbatim arguments (no quoting through `cmd`); that launcher went away with the removed desktop mode | session, eaf275c (removed in d4dbe47) |
| Too many profile options, most of which did not work | Desktop worker tabs, "after the location's last page", and "do not open profiles" were kept alongside the working options | Only **With the Python script (batches)** (default) and **In the extension, after each page** remain | d4dbe47 |
| Preferences reset to defaults after an option was removed | A saved value no longer in the allowed list made the whole preferences file fail validation | `upgradeZillowProfileMode` maps old values in a Zod `preprocess` step (preferences, jobs, settings files); covered by a test | d4dbe47 |
| Without Python, profile reading failed with no clear reason | The app ran `python` without checking it exists (Windows' Store placeholder `python.exe` also does nothing useful) | `findPython` (`apps/desktop/src/python.ts`) looks for `python`, then `py -3`, and needs a real Python 3 version; **Start** refuses a job in Python mode and **Read profiles** stops with profiles kept queued, both with install instructions or the extension-mode alternative; the script is started with the command that was found | fix/zillow-release-bundle |
| Users had to install Python themselves before the default profile mode worked | Python is not part of Windows; the script ran with whatever `python` was on PATH | The installer ships Python's official embeddable package (`scripts/fetch-python-embed.mjs` downloads it at build time, pinned to 3.14.10 and the SHA-256 python.org publishes, into `resources\python`); `findPython` uses it first; the launch command is quoted because the install path may contain spaces | fix/zillow-release-bundle |
| Users could not see which Python reads profiles, or fix a missing one from the app | Python was found silently at run time | **Settings → Preferences → Zillow → Python** shows the version and where it comes from; when none is found, **Install Python** opens a setup-style window that downloads python.org's 3.14.10 installer, checks its published SHA-256, installs it quietly for the current Windows user (no admin), and shows the installed version | fix/zillow-release-bundle |
| With **Show Chrome** off, the Python script read no profiles (every one "not opened") | Hidden Chrome runs headless, and headless Chrome refuses several addresses on its command line ("Multiple targets are not supported in headless mode") and quits at once | When Chrome is hidden the script starts it empty and opens each profile as a new tab through Chrome's local DevTools connection (`open_tab`); visible Chrome is unchanged. Checked all four Show Chrome / Show the terminal combinations with LeadsGhr's own Python: the windows appear only when turned on, and every profile is read | fix/zillow-release-bundle |

### Zillow results, jobs, preferences and CSV

#### What it does

- The **Zillow Scraper** page shows two bento tiles (a picture of zillow.com drawn with placeholder shapes, and the install steps) and a **Jobs** table: every job sent to the extension, newest first (removed ones hidden), with status (Not started, Running, Paused, Stopped, Stopped by Zillow, Finished; the extension's last message on hover), locations checked of the total, agents saved, and **Open results**.
- The results view (the page header's `<` back control, the same one as Location and Crawl Results) shows one status row: the extension's message and counts on the left, and the run state on the right. Below that are the agent count, a search box (name, brokerage, location), **Read profiles** / **Stop profiles**, and **Export CSV**, above the shared table with New Search's pager (25 / 50 / 100 per page, 50 first). **Start scraping** stays on the overview header only.
- Columns: #, Agent, Brokerage, Type (Agent or Team), Rating (with reviews), Price range, Sales (12 mo), Listed in (every location of the run the agent appeared in), Zillow profile link, plus profile columns: Team role, Phone, Office phone, Email, Office address, Total sales, Average price, Years of experience. A cell shows **-** when Zillow shows nothing or the profile is not read yet. Once read, Sales and Price range show the profile's figures.
- The table updates live as agents and profiles are saved.
- **Export CSV** writes `C:\LeadsGhr\exports\zillow-agents-<date-time>.csv` (UTF-8 with BOM so Excel opens it correctly; every column plus first-seen time) and offers **Show in folder**.
- **Preferences → Zillow** has three cards: **Zillow timing** (pause between results pages, pause between locations, read agent profiles, pause between profiles, profile worker tabs, show Chrome, show the terminal), and **Zillow result fields** (which columns show). All are in **Export settings / Import settings** under section Zillow.

#### How it is implemented

1. **SQLite tables** (created at startup in `apps/desktop/src/zillow-coverage.ts`; every table has an `id`):
   - `zillow_coverage_runs` (id, created_at, total),
   - `zillow_coverage_items` (one row per location per run: key, state, kind, name, status, reason, checked_at; unique per run and location),
   - `zillow_agents` (one row per agent, unique by `profile_url`, updated with the latest card; `profile_json` holds the profile summary once read, added with `ALTER TABLE` to older databases at startup),
   - `zillow_agent_locations` (which agent was listed in which location of which run, with sales in that location; unique per agent, run and location).
2. **Saving.** `saveCards` upserts each agent by profile link and records the location; `saveProfiles` writes `profile_json`. Nothing leaves the computer.
3. **IPC channels.** `leadsghr:zillow:launch`, `:status` (also pushed to windows), `:list-jobs` (Jobs table, refreshed every 5 s and when the extension saves), `:agents` (rows of a run), `:profiles:start`, `:profiles:stop`, `:export`, `:show-export` (only opens files named `zillow-agents-*.csv` in the exports folder), `leadsghr:zillow-coverage:start`, `:latest`, and the legacy `leadsghr:zillow:close` (kept for older pages; does nothing now). All inputs are validated with Zod and only accepted from app windows.
4. **Live updates.** `zillow.ts` keeps a `revision` number that goes up whenever agents or profiles are saved (from the extension's files or the Python script), and sends it with the status. `zillow-results-view.tsx` reloads the table whenever `revision`, checked count, agent count or state changes.
5. **CSV.** `zillowAgentsToCsv` in `packages/export/src/index.ts` builds the file with a `\uFEFF` byte-order mark and Windows line endings.
6. **Preferences** (`desktopPreferencesSchema` in `packages/schemas/src/index.ts`): `zillowPagePauseSec` (10–120, default 20), `zillowLocationPauseSec` (15–300, default 30), `zillowProfileMode` (default `python`), `zillowProfilePauseSec` (5–120, default 10), `zillowProfileWorkers` (1–4, default 2; a saved 5–8 is read as 4), `zillowProfileShowChrome`, `zillowProfileShowTerminal`, and `zillowField*` booleans for each column. By default Agent, Rating, Price range, Zillow profile and all profile columns are shown; Brokerage, Type, Sales and Listed in are hidden (owner's choice, 27 Nov 2026). Every field is still saved and exported. They are listed in `PREFERENCE_SECTIONS` in `packages/schemas/src/preferences-file.ts`; the removed `zillowShowChrome` is ignored on import.
7. **Screens.** `packages/app/src/zillow-page.tsx` (page, tiles, Jobs table), `zillow-coverage-picker.tsx`, `zillow-results-view.tsx`, `zillow-mark.tsx` (Zillow's house mark, used in the sidebar, the picture and the License page), and the Zillow cards in `packages/app/src/profile-page.tsx`.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| CSV file contained an invisible literal character in the source, which is fragile and hard to review | The byte-order mark was typed as a raw character | Written as the `\uFEFF` escape | 113ec76 |
| Results table did not update while profiles were being saved | The table only reloaded when the location count, agent count or state changed; saving a profile changed none of them | A `revision` counter goes up on every saved agent or profile and the table reloads when it changes | 044cc84 |
| Zillow preference cards looked different from the other Preferences cards | Built with their own layout | Restyled to match the other cards | 044cc84 |
| Table showed too many columns by default | Every column was on | **Zillow result fields** preferences, with the owner's chosen defaults | bfed74e |
| Contact and sales details were missing from the table | Only the results list was read | Each agent's profile summary is read and shown in new columns | 113ec76 |
| Preferences reset when a profile-mode value was removed | See previous section | `upgradeZillowProfileMode` preprocess | d4dbe47 |

### Known limits (both tools)

- Google and Zillow may still show their check pages, especially on long jobs. Split large jobs and run them at different times.
- Each run continues only while the extension's page stays open; closing it stops the run (resume later).
- One job runs at a time per extension; the list keeps the 50 newest.
- The `scraper` and `zillow` license slots need the updated `license` Edge Function, which goes live only when pushed.
- Zillow's Terms of Use restrict automated access; the owner decided on 26 November 2026 to read the public agent directory for a research program. The extension never signs in or submits a form.
- Not built yet for Zillow: the agent's website and social links, and a **Download extension ZIP** button in the app.

## Part 4: Platform, licensing, design system and dashboard

This part covers what wraps every LeadsGhr feature: the license keys that unlock the products, the Windows installer and automatic updates, where LeadsGhr keeps its data, the splash screen, the design system (tokens, themes, fonts, logo, sidebar icons), Preferences with import and export, the Profile page, and the Dashboard.

Evidence comes from the code on `feature/zillow-scraper` at commit `530c43e` (30 November 2026), the documentation in `docs/`, and git history. Most commit messages in this area have no body, so a cause is listed only when a diff, code comment, or document shows it.

### License keys (access control)

#### What it does

- LeadsGhr has **no sign-up and no email verification**. Each **license key** has a name, email, and role (`admin` or `user`). The owner creates the first admin key in Supabase; admins create more users from the desktop app. The key unlocks the desktop app and each Chrome extension.
- **Roles.** An **admin** license shows **Settings → Users** and can create or revoke other keys (name, email, role, expiry). A **user** license gets the same products without that page. The sidebar footer shows Admin or User from the active license.
- **One key, one activation per product.** One key can be activated once on each of the **Desktop app**, **LeadsGhr Mailer**, **LeadsGhr Tracker**, **LeadsGhr Scraper**, and **LeadsGhr Zillow**. Each activation is tied to the computer or browser that used it, so the key cannot be shared. Activating the desktop app leaves the extension slots free.
- **Desktop:** after the splash screen, the app shows a full-screen license screen (headline "Unlock your lead workspace", a key illustration, a one-line key field, **Activate LeadsGhr**, and chips for the products a key covers). Nothing else opens until a key is active.
- **Extensions:** the license screen is the first thing every extension popup or page shows (360 px wide, product logo, "License required to continue").
- **Hidden typing:** each character shows for one second as it is typed and then turns into a dot. Pasted text turns into dots at once.
- **Settings → License** (desktop) shows a status card: Active badge, Admin/User role, licensed-to name and email, activation date, the key at its real length with only its **last 8 characters** visible, a **copy** button, the expiry date with a progress bar and days left, a **Used on** list per product with **Check now**, and a privacy note.
- **Settings → Users** (admin licenses only) lists every key on the page; **Add user** in the page header opens a right-side drawer to create one (name, email, role, expiry). After create, the desktop main process emails the new key to that address with Gmail (nodemailer, `EMAIL_USER` / `EMAIL_PASSWORD` in the repository `.env`) and still shows the full key once in the drawer so the admin can copy it if the email fails.
- **Expiry:** a key has an expiry date. An expired, revoked, or wrongly used key cannot be renewed by the user. The screen tells them to ask the admin for a new key, with a clear message for each case (does not exist, expired on a date, turned off, used on another computer, not activated here, offline too long, service not answering).
- **Start-up check:** every product checks its key with Supabase on start. The desktop app does it during the splash screen. Extensions do it at browser start-up and when a popup opens, at most once an hour. If the key is expired, revoked, or used elsewhere, the local license is removed and the license screen returns.
- **Offline grace:** without internet a product keeps working for **7 days** after its last successful check (`OFFLINE_GRACE_DAYS`).
- **Local mode for development:** with `LEADSGHR_MODE=local`, license keys are switched off for testing. The desktop app honours this only when run with `pnpm dev`. An installed copy always needs a key. Local mode shows no label, and the **License** entry under Settings is hidden because there is no key to show.

#### How it is implemented

1. **Shared logic: `packages/license/src/index.ts`**
   - `LICENSE_PRODUCTS` lists the slots: `desktop`, `mailer`, `tracker`, `scraper`, `zillow`.
   - `LICENSE_ENDPOINT` is the URL of the Supabase Edge Function `license`.
   - `normalizeLicenseKey` removes spaces and line breaks. It accepts a 32-character key that matches the alphabet exactly (case-sensitive), or an older 64-character hex key, which it lower-cases.
   - `callLicenseService` sends `POST { action: 'activate' | 'check' | 'list_users' | 'create_user' | 'revoke_user', key, product, installationId, ... }`. It throws only when the service cannot be reached (an HTTP 5xx status or an unexpected answer), so the caller can decide whether offline use is allowed.
   - `applyLicenseResponse` turns an answer into a `StoredLicense` (the full key, role, name, email, expiry, last 8 characters, product slots, activation date, and last check time) and a `LicenseView`. The view is all the UI ever receives, and it never contains the full key.
   - `listLicenseUsers`, `createLicenseUser`, and `revokeLicenseUser` wrap the admin actions.
   - `checkStoredLicense` runs the start-up check. When the service cannot be reached, `withinOfflineGrace` allows 7 days from `lastCheckedAt`, provided the key has not expired. After that the product locks with reason `offline`.
   - `activateLicense` checks the key's format locally first, so a malformed key never reaches the service.
   - `licenseMessage` holds the plain-English text for each lock reason.
   - `isLocalMode`, `modeFromEnvFile`, and `localLicenseView` implement local mode. Only the exact value `local` counts. Any other value, a typo, or a missing line means production.
   - `maskKeyForDisplay` and `applyMaskedKeyEdit` (plus the React hook `useMaskedKey` in `packages/license/src/masked-key.tsx`, `KEY_REVEAL_MS = 1000`) keep the real key in memory while the field shows dots. They also keep the caret in place when a character turns into a dot.
2. **Supabase database**
   - `supabase/migrations/0005_license_keys.sql` creates two tables:
     - `license_keys`: `id`, `license_key` (unique), `name`, `email`, `expires_at`, `revoked_at`, `created_at`.
     - `license_activations`: `license_id`, `product`, `installation_hash`, `activated_at`, `last_checked_at`.
     - Both tables have row-level security with no policies, and access is revoked from `anon` and `authenticated`. Only the Edge Function (service role) and the owner in the SQL editor can read them.
     - It also adds the functions `normalize_license_key`, `create_license_key`, `reset_license_product`, and `revoke_license_key`, and the view `license_overview`, all locked to the owner.
   - `0006_license_key_32.sql` changes key generation. It hashes the name, email, creation time, and a random UUID with SHA-256, and each of the 32 bytes picks one character from a 64-character alphabet with no look-alikes or quotes (`ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*?`). It loops until the key has a capital letter, a small letter, a digit, and a special character, and is unique. The format check accepts both the 32-character format and the old 64-character hex format.
   - `0007_id_columns.sql` gives `license_activations` an `id` primary key and enforces one activation per key and product with `unique (license_id, product)`. It also added a unique `id` to `user_profile`. `0012_drop_user_profile.sql` removes that table: sign-up profiles are not used, and name, email, and role live on `license_keys`.
   - `0008_license_roles.sql` adds `role` (`admin` | `user`, default `user`) to `license_keys`, updates `create_license_key` to take an optional role, refreshes `license_overview`, and grants `create_license_key` to `service_role` so the Edge Function can create users for admins.
3. **Edge Function: `supabase/functions/license/index.ts`**
   - It validates the request: the action, a product from `PRODUCTS`, and an installation ID of 16 to 100 safe characters.
   - It looks up the key and answers `invalid`, `revoked`, or `expired` when the key cannot be used.
   - It hashes the installation ID (`sha256('leadsghr-installation:' + id)`), so the raw ID is never stored.
   - On `activate` it inserts an activation if the product slot is free. If two activations race, the loser re-reads the slot and is told it is `used`.
   - On `check` it confirms that the slot belongs to this installation (`active`, `used`, or `not_activated`) and updates `last_checked_at`.
   - On `list_users`, `create_user`, and `revoke_user` it requires an active admin key on this installation; `create_user` calls `create_license_key` and returns the new full key once.
   - Answers contain the status, expiry date, last 8 characters, role, name, email, product slots, and activation date. The function reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from its environment.
4. **Desktop: `apps/desktop/src/license.ts`**
   - The license is stored in `C:\LeadsGhr\data\license.bin` and the random installation ID in `installation.bin`. Both are encrypted with Electron `safeStorage` (Windows per-user encryption).
   - `installation.bin` is kept when a license is removed, so the same installation can activate again.
   - IPC channels:
     - `leadsghr:license:status` runs the start-up check once per session; `force` re-checks.
     - `leadsghr:license:activate` takes input of up to 200 characters.
     - `leadsghr:license:copy` writes the full key to the clipboard from the main process, so the key never reaches the renderer.
     - `leadsghr:license:users:list`, `...:create`, and `...:revoke` are admin-only.
   - Every handler rejects calls that do not come from a LeadsGhr window.
   - `localMode()` returns false whenever `app.isPackaged`. Otherwise it reads `LEADSGHR_MODE` from the environment or from the repository's `.env`.
5. **Desktop UI: `packages/app/src/license-page.tsx` and `packages/app/src/users-page.tsx`**
   - `loadLicense`, `LicenseScreen`, and `LicenseSettingsPage` live in `license-page.tsx`; `UsersPage` is the admin Users screen.
   - `packages/app/src/leads-ghr-app.tsx` starts the license check while the splash screen is showing. After the splash it shows "Checking your license..." until the key and that key's role are both loaded, then opens the app. There is no separate permissions screen. `LicenseScreen` stays up until the role for the entered key is loaded. **Log out** in the sidebar deletes `license.bin` and returns to the license screen. The installation id is kept, so the same key can be entered again on this computer.
   - The **License** menu item is hidden when `license.local` is true. **Users** appears only when `license.role === 'admin'` (including local mode, which is treated as admin for UI testing; creating users still needs a real admin key).
6. **Extensions: `packages/license/src/extension.tsx`**
   - The record is kept in `chrome.storage.local`, encrypted with AES-GCM using a random 256-bit key that is also stored there. This is an allowed exception to the extension-data rule, because entering the key again recreates the record.
   - It sets the flag `leadsghr.licenseActive`, which content scripts read before acting in Gmail.
   - `LicenseGate` wraps each extension's entry pages. `RECHECK_MS` is one hour.
7. **Local mode for extension builds**
   - `scripts/local-mode.mjs` reads `LEADSGHR_MODE` when an extension is built. Each `vite.config.ts` defines `__LEADSGHR_LOCAL_MODE__`.
   - In local mode the packaging scripts (`scripts/package-*.ps1`) write the ZIP to a temporary file and update only `C:\LeadsGhr\extensions`, never the ZIPs committed in the repository.
8. **Owner commands (Supabase SQL editor)**
   - `select public.create_license_key('Name', 'email@example.com', '2026-12-31', '<access-role-id>');` creates a key for that role. `0011_license_key_access_role.sql` stores the role id on the key and uses it when generating the key. `0010_license_overview_access_role.sql` builds the older overview only while `user_access_roles` and `license_keys.role` still exist. After `0011` has already removed them, `0010` leaves the current view in place so a later deploy can record it.
   - `update public.license_keys set access_role_id = '44444444-4444-4444-8444-444444444444' where lower(email) = 'you@example.com';` assigns the Admin role.
   - `select * from public.license_overview;` lists every key, its role name, and where it is used.
   - `select public.reset_license_product('<key>', 'mailer');` frees one product slot, for example after a PC is reinstalled.
   - `select public.revoke_license_key('<key>');` turns a key off.
9. **Tests:** `packages/license/tests/license.test.ts` covers key format, masking, role/email on activation, offline grace, and local-mode parsing.

**Things to know:**
- AGENTS.md lists four product slots (desktop, Mailer, Tracker, Scraper), but the code also has a fifth, `zillow`, in both `LICENSE_PRODUCTS` and the Edge Function.
- The `Reset Password` block on the Profile page is a disabled placeholder that still mentions "Supabase sign-in". That sign-in design was replaced by license keys.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The first key design (short `LGHR-XXXX-…` keys, stored only as a hash, with a free-text label) did not record who a key belonged to. | Not recorded. The first migration took only a label and an expiry date. | Keys were rebuilt as 64-character keys made from the person's name, email, creation time, and a random part. `license_keys` now stores the name and email, and the license screen moved to the splash style. | `d3ab720` (first version `31033a0`) |
| 64-character hex keys were long and hard to type. | They used only 16 different characters (0–9, a–f). | Keys became 32 characters from a 64-character alphabet with no look-alikes. New migration `0006`. Old 64-character keys still work in the app, the Edge Function, and SQL. | `36907c3` |
| After the switch to 32-character keys, the extension screen still said "Paste your 64-character license key". | The length was typed into the placeholder text. | The placeholder now reads from `LICENSE_KEY_LENGTH`. The rebuilt, licensed Tracker ZIP was committed so the installer ships it. | `36907c3` |
| The license screen did not match the size of the splash page. | Its logo, headline, and column were sized on their own. | It now uses the splash sizes (44 px headline, 17 px description, 460 px column) and the new logo file. | `c7b257f` |
| The key field wrapped onto two lines, and the icon sat at the top instead of beside the text. | The field was a two-row `textarea` with its items aligned to the top. | It is now one row, does not wrap, has a fixed height, and keeps the icon and text centred, on both the desktop and extension screens. | `82f7ce8` |
| Anyone looking at the screen could read a key as it was typed. | The field showed plain text. | Typed characters are hidden: each shows for one second and then becomes a dot, and a paste is hidden at once (`useMaskedKey`). | `b5cc6ce` |
| The full key should not be shown or sent to the screen, but people still needed to copy it. | Not recorded. | Settings → License shows only the last 8 characters, and **Copy** works through `leadsghr:license:copy`, which writes to the clipboard in the main process. The key is shown at its real length (dots, then the last 8 characters). | `c99a625`, `b672ca8` |
| Two Supabase tables had no `id` column. | `license_activations` used a two-column primary key (`license_id, product`), and `user_profile` was keyed by `user_id`. | Migration `0007`: `id` became the primary key, and one activation per key and product is enforced by a unique constraint. `user_profile` got a unique `id`. The "every table has an id" rule was added to AGENTS.md. | `b3b4f55` |
| Development and testing needed a way to run without a key. | Every run asked for a license. | `LEADSGHR_LOCAL_MODE` was added, later renamed `LEADSGHR_MODE` with the values `local` and `production`. The desktop app honours it only when not installed. A local extension build never replaces the committed ZIPs. | `331c94a`, `5676106` |
| A "LOCAL MODE" strip appeared, and the License page showed an empty key in local mode. | The first local-mode design added visible labels. | Following the owner's choice, all local-mode labels were removed and the License page is hidden when no license is needed. | `75d4704` |

### Installer, setup and uninstall windows, releases, and auto-update

#### What it does

- People download one small file, **`LeadsGhr-Setup.exe`** (under 1 MB), from the latest GitHub Release. It opens a branded LeadsGhr window (plain white, headline, and progress bar), downloads the app (about 100 MB), checks it, installs it for the current user, and opens LeadsGhr. The installer is not code-signed, so Windows may show "Windows protected your PC": choose **More info**, then **Run anyway**.
- **Uninstalling** from Windows Settings opens LeadsGhr's own window ("Uninstall LeadsGhr?"). By default the data in `C:\LeadsGhr` is kept. Ticking **Also delete my LeadsGhr data** removes it as well. After you choose **Uninstall**, a "Removing LeadsGhr…" window follows and then shows "LeadsGhr was removed".
- **Every push to `main`** builds a new release named `v0.1.<run number>`.
- **Auto-update:** installed copies (0.1.3 and later) check GitHub Releases at start-up and every 4 hours. They show an update banner, download the new version automatically unless **Settings → Preferences → Updates → Download updates automatically** is off, and offer to restart. A downloaded update also installs when the app closes. Updates never show the uninstall window and never delete data.
- The app version is shown at the bottom of the splash screen and in Preferences → Updates.

#### How it is implemented

1. **Release workflow: `.github/workflows/release.yml`** (on push to `main` or a manual run, on `windows-latest`)
   1. Writes version `0.1.${run_number}` into the CI copy of `apps/desktop/package.json`. Nothing is committed.
   2. Runs `pnpm install --frozen-lockfile`.
   3. Builds all four extension ZIPs fresh from the commit (`pnpm build:extension`, `build:mailer-extension`, `build:scraper-extension`, `build:zillow-extension`), stops if any build fails, and checks that every ZIP exists, because the installer bundles them.
   4. Runs `pnpm build` with `CSC_IDENTITY_AUTO_DISCOVERY=false`, giving an unsigned build.
   5. Checks that `LeadsGhr-Setup.exe`, `LeadsGhr-Installer.exe`, `LeadsGhr-App-x64.nsis.7z`, and `latest.yml` exist, and that `latest.yml` has the right version and points at the package and the installer.
   6. Publishes the release with `softprops/action-gh-release@v2`.
2. **Build chain (`apps/desktop/package.json` → `build`)**
   - `generate-tokens.mjs` → `electron-vite build` → `build:uninstall` (compiles `LeadsGhr-Uninstall.exe`) → `electron-builder --publish never` → `scripts/finish-web-installer.mjs` → `build:setup` (compiles `LeadsGhr-Setup.exe`).
3. **`apps/desktop/electron-builder.yml`**
   - Uses the `nsis-web` target, so electron-builder produces `LeadsGhr-Installer.exe`, the `.nsis.7z` app package, and `latest.yml`. `appPackageUrl` is the "latest release" download URL.
   - `extraResources` bundles the app icon, the Tracker, Mailer, and Scraper ZIPs, and `LeadsGhr-Uninstall.exe`.
   - `npmRebuild: false`, because the root `postinstall` already rebuilds `better-sqlite3` for Electron.
   - `publish` (GitHub owner and repo) tells installed copies where to look for updates.
4. **`apps/desktop/scripts/finish-web-installer.mjs`** renames electron-builder's package (`@leadsghrdesktop-<version>-x64.nsis.7z`) to `LeadsGhr-App-x64.nsis.7z` and rewrites `latest.yml` to match.
5. **Setup program: `apps/desktop/setup/LeadsGhrSetup.cs`**
   - A C# 5 WinForms program, compiled by `setup/build-setup.ps1` with the `csc.exe` that ships with Windows (.NET Framework 4.x), so it needs nothing extra.
   - It reads `latest.yml`, downloads the installer and the package, checks both against the SHA-512 hashes in `latest.yml`, then runs `LeadsGhr-Installer.exe /S --force-run --package-file=…`.
   - Test options: `--feed`, `--dry-run`, and `--preview <state> --screenshot <file.png>`.
   - It embeds the fonts Plus Jakarta Sans Regular, SemiBold, and Bold, plus `Tokens.g.cs` for its colours and sizes.
6. **Uninstall program: `apps/desktop/setup/LeadsGhrUninstall.cs` + `Brand.cs`**
   - Ask mode returns exit code 0 (uninstall, keep data), 2 (uninstall and delete data), or 1 (cancel).
   - With `--watch <app.asar>` it starts a copy of itself from `%TEMP%` in progress mode, which waits until the app files are gone.
7. **`apps/desktop/setup/installer.nsh`** (electron-builder include)
   - `customInstall` sets the Windows uninstall command to `… /currentuser /S --ask`.
   - `customUnInit` runs the branded window only when `--ask` is present and the run is not an update. If the window is missing, it shows a plain confirmation box instead.
   - `customUnInstall` deletes `<SystemDrive>\LeadsGhr`, the old `%APPDATA%\@leadsghr\desktop` folder, and the updater cache, but only when data deletion was chosen.
8. **Auto-update (`apps/desktop/src/main.ts`)**
   - Uses `electron-updater`'s `autoUpdater`.
   - `startAutoUpdates` checks at start-up and every 4 hours, sets `autoInstallOnAppQuit`, and follows the `autoUpdate` preference (`applyAutoUpdatePreference`).
   - IPC: `leadsghr:app:version`, `leadsghr:update:status`, `leadsghr:update:check`, `leadsghr:update:install`, plus the `leadsghr:update:event` push to every window.
   - In development the state is `unsupported`. `LEADSGHR_UPDATE_URL` can point at a test feed.
   - The renderer side is in `packages/app/src/updates.tsx` (`UpdateBanner`, `useAppVersion`, `useUpdateState`).
9. **Supabase deploy: `.github/workflows/supabase-deploy.yml`**
   - Runs on a push to any branch that changes `supabase/migrations/`, `supabase/functions/`, `supabase/config.toml`, or the workflow file.
   - Runs `supabase db push` and deploys every function (`--use-api`, no Docker).
   - Needs the secret `SUPABASE_ACCESS_TOKEN` and the variable `SUPABASE_PROJECT_ID`.
   - A manual run offers a dry-run option and a one-time `mark_applied` option to record migrations that were already run by hand in the SQL editor.
10. **Native SQLite module:** the root `postinstall` runs `electron-rebuild -f -o better-sqlite3` (`rebuild:native`), so the database driver is built for Electron rather than plain Node.

**Things to know:**
- Until 0.1.14 the release workflow built only the Tracker and Mailer ZIPs, so the installer shipped whatever Scraper ZIP was last committed, and the Zillow extension was not bundled at all. From 0.1.15 it builds all four and bundles `leadsghr-zillow.zip` (see the Zillow problems table).
- A local `pnpm build` needs all four ZIPs in their `apps/*` folders: run `pnpm build:extensions` first in `production` mode (a `local` build leaves the repository ZIPs unchanged).

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| SQLite failed at startup with a `NODE_MODULE_VERSION` mismatch. | `better-sqlite3` had been built for plain Node, not for Electron's version of Node. | A root `postinstall` runs `rebuild:native` (`electron-rebuild -f -o better-sqlite3`) and the README explains the manual fix. Later `npmRebuild: false` stopped electron-builder from rebuilding it again while packaging. | `5d80a1e` (rule kept in `electron-builder.yml`) |
| The full installer was large and the app bundled packages it did not need at run time. | The runtime libraries (React, zod, undici, electron-updater, and others) were listed as app dependencies, so they were copied into the package even though electron-vite already bundles them into the code. | They were moved to `devDependencies`, leaving only `better-sqlite3` as a runtime dependency, and the build switched to the `nsis-web` target: a small setup program that downloads the app package. | `56baf41` |
| The web installer's app package name was not safe to use as a GitHub release file name. | electron-builder names the package after the internal app name `@leadsghr/desktop`, and the `@` is not safe in release asset names. The internal name could not change because it decides where installed copies keep their data. | `finish-web-installer.mjs` renames the package to `LeadsGhr-App-x64.nsis.7z` and updates `latest.yml`. The file and its hashes do not change. | `56baf41` |
| The standard installer did not look like LeadsGhr. | electron-builder's default NSIS screens. | A branded C# setup window that downloads, checks the SHA-512 hashes, and runs the installer silently. electron-builder's own exe was renamed `LeadsGhr-Installer.exe`. | `1df649d` |
| Uninstalling could not keep or delete user data on request. | Not recorded. The default uninstaller had a plain "Are you sure?" box. | A branded uninstall window that keeps data by default, with an opt-in tick box, wired in through `installer.nsh`. Updates never show it. | `749f939` |
| The setup and uninstall windows opened low and to the right instead of in the centre. | `FormStartPosition.CenterScreen` used the window size from before the DPI-scaled size was applied (code comment). | Position is set by hand in `OnLoad` once the final size is known, centred on the screen the mouse is on. | `aabd79a` |
| Release builds broke while packaging extensions on GitHub's Windows runners. | `Expand-Archive` failed on newer runners with "Cannot find an overload for ExtractToDirectory" (code comment). | New `scripts/expand-extension-zip.ps1` unpacks with .NET `ZipFile` directly, refuses unsafe paths, and never overwrites existing files under `data\`. | `2255d51` |
| The bold font in the C# windows came out wrong, and some letters drew with holes. | GDI+ loaded the bold file under the same family name as the regular file, and the font's overlapping outlines were cut out by the default fill (code comments). | The bold font gets its own font collection, and text is drawn with a winding fill. | `749f939` |
| The setup and uninstall windows went through several looks: a dot grid, then plain white, then no corner logo, then the headline at the top. | Owner design feedback. | Final design: plain white background, headline at the top, matching the uninstall window. | `f93c01d`, `a82ed9b`, `f1b8c47`, `56a04dd` |
| The C# windows could not use the app's variable font. | Windows' GDI+ cannot use variable fonts (THEME_README). | The C# windows embed static Plus Jakarta Sans Regular, SemiBold, and Bold files from `setup/assets/`. | `db106da` |

### Data folder `C:\LeadsGhr\data` and first-start migration

#### What it does

- All of LeadsGhr's own data lives in one easy-to-find folder that survives uninstalling and reinstalling the app:
  - `C:\LeadsGhr\data`: the SQLite database, `preferences.json`, `search-criteria.json`, `profile.json`, and the license files.
  - `C:\LeadsGhr\exports`: CSV exports.
  - `C:\LeadsGhr\extensions`: extension ZIPs and their ready-to-load folders.
  - `C:\LeadsGhr\settings`: exported settings files.
- The first time a version with this folder starts, it copies older data from `%APPDATA%\@leadsghr\desktop`.

#### How it is implemented

1. `apps/desktop/src/paths.ts`:
   - `leadsGhrRoot()` is `<SystemDrive>\LeadsGhr` on Windows and `Documents/LeadsGhr` on other systems.
   - It also defines the exports, extensions, and settings subfolders.
   - `leadsGhrDataDirectory()` returns `LEADSGHR_DATA_DIR` when that is set (for example for performance tests), otherwise `…\data`.
2. `apps/desktop/src/data-folder.ts`, `prepareDataFolder()`, is called first in `app.whenReady()` (`main.ts`):
   1. Creates the folder.
   2. Copies `leadsghr.sqlite` together with its `-wal` and `-shm` files, but only when the new folder has no database yet.
   3. Copies `preferences.json` and `search-criteria.json` only when they are missing.
   4. Never overwrites, for example after a reinstall, and leaves the old files in place as a backup.
   5. If the folder cannot be created, falls back to the old location.
3. `leadsGhrDataFile(name)` is used by the license, preferences, profile, and database code.
4. The profile (`packages/app/src/account-data.ts`) is saved to `profile.json` through `leadsghr:profile:save`, and localStorage keeps a fast copy for the first frame.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Data was hidden in `%APPDATA%\@leadsghr\desktop` and was hard to find, back up, or keep across a reinstall. | Electron's default user-data folder. | Data moved to `C:\LeadsGhr\data`, with a one-time, non-destructive copy that moves the database together with its WAL files. | `632692b` |
| CSV exports and the extension ZIP were scattered. | Not recorded. | Both now go under `C:\LeadsGhr\exports` and `C:\LeadsGhr\extensions`. | `068aeb3` |

### Splash screen and version display

#### What it does

- A full-screen splash shows the LeadsGhr logo, a short message, and a loading bar on a dot-grid background in the brand gradient. The version number sits at the bottom ("Version 0.1.x").
- The license check runs while the splash is showing.

#### How it is implemented

- `packages/app/src/splash-screen.tsx` (`SplashScreen`, `SplashBackground`):
  - The splash shows for a **minimum of 10 seconds**. The bar eases up to 92% and reaches 100% once the fonts are ready, or after a 5-second fallback.
  - With reduced motion the bar does not animate.
  - The version comes from `useAppVersion()` (IPC `leadsghr:app:version`).
- The dot grid is `.la-splash__dots` in `packages/ui/src/styles.css`. The license screen reuses `SplashBackground`.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The splash background used curved purple line fans that did not match the brand. | Design change. | Replaced with a dot grid in the brand gradient, also used by the license screen. | `926925c`, `36572b1`, `f12fd7e` |
| The splash had to wait for the logo image to load. | The logo was an image file. | The logo is drawn from tokens, so the splash now waits only for the fonts (code comment). | `08cbe0f` |

### Design tokens (one file for the whole look)

#### What it does

Every colour, font, text size, weight, space, corner radius, border, shadow, and button or field size in the desktop app, all the Chrome extensions, and the setup and uninstall windows comes from one file. Changing the brand colour there re-themes the whole product, and the soft tints follow automatically.

#### How it is implemented

1. **`packages/ui/src/tokens.css`** has three blocks:
   - `:root, [data-theme='light']` holds the light values.
   - `[data-theme='dark']` holds the dark values.
   - `:root, [data-theme]` builds the role tokens (`--ui-color-primary`, `--ui-color-text`, `--ui-color-surface`, and so on), the text and spacing scales, and the control sizes.
   - Tints are mixed from the brand colour with `color-mix()`.
   - The fonts are declared there with `@font-face` from `packages/ui/src/fonts/`.
2. **Generator: `scripts/generate-tokens.mjs`** writes copies for code that cannot read CSS variables:
   - `packages/ui/src/tokens.generated.ts`, used by Gmail content scripts and Electron's window background colour.
   - `apps/desktop/setup/Tokens.g.cs`, used by the C# windows.
   - It resolves `var()`, `color-mix(in srgb, …)`, and simple `calc()`.
   - It runs before `dev` and every build (root and desktop `package.json`, and `pnpm tokens`). `--check` fails when a copy is out of date.
3. **How each part reads the tokens:**
   - The desktop app imports `globals.css`, which maps the tokens to Tailwind and shadcn names.
   - The shared components in `packages/ui/src/components/ui/` use those token classes.
   - Extension pages import `@leadsghr/ui/tokens.css`.
   - The C# windows read `Tokens.*` and `Brand.*`.
4. **Test: `packages/ui/tests/tokens.test.mjs`** (`pnpm --filter @leadsghr/ui test`) checks that:
   - the generated copies are current;
   - no hex or rgb colour is typed into styles, app, extension, or license code, or into the C# windows (`Color.FromArgb(0x…)` and `Color.White` are flagged);
   - no px font size, px corner radius, or typed font name appears in the stylesheets;
   - every `--ui-*` or `tokens['…']` used in code exists;
   - changing `brand-primary` re-tints the derived colours.
   - The only colours allowed in code are third-party logos: Facebook and LinkedIn in `pipeline-provider-icon.tsx`, and Zillow's blue in `zillow-mark.tsx`.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Colours, sizes, and fonts were typed in many places, so the look could not be changed in one place. | Values had spread across stylesheets, components, extensions, and the C# windows. | One tokens file, generated copies for TypeScript and C#, and a test that fails on typed values. | `31688f7` |
| The token check failed on some computers even when nothing had changed. | Git can change line endings on checkout (CRLF versus LF), so the generated file did not match byte for byte (code comment). | The check converts both texts to LF before comparing. | `48d713a` |

### Light and dark themes, fonts, display size, and font size

#### What it does

- **Settings → Preferences → Appearance:**
  - **Theme:** Light (default), Dark, or Match Windows. Light is white cards on a `#FAFAFA` canvas with charcoal text and green actions. Dark is charcoal surfaces with light text and bright green actions.
  - **Font size:** 80–150% in steps of 10. It scales only the text; spacing and controls stay the same.
  - **Display size (zoom):** 70–200%. It has a − 100% + stepper, a Reset link, and a keyboard shortcuts row. **Ctrl +**, **Ctrl −**, and **Ctrl 0** change the same saved setting.
- Fonts are **Plus Jakarta Sans** for the interface and **IBM Plex Mono** for numbers and technical labels. Both are bundled, so no internet is needed.
- The Chrome extensions and the setup and uninstall windows always use the light theme at 100%.

#### How it is implemented

1. **`packages/app/src/theme.ts`:**
   - `applyTheme` sets `data-theme` on the page.
   - `applySavedTheme` reads `localStorage['leadsghr.theme']` before the first paint, so the wrong theme never flashes.
   - `followSystemTheme` listens to `prefers-color-scheme` for Match Windows.
   - `applyFontSize` sets `--ui-font-scale`. Every `--ui-text-*` size is `calc(<px> * var(--ui-font-scale))`.
2. **Preferences** (`packages/schemas/src/index.ts`): `theme` (`light` / `dark` / `system`), `displaySize` (70–200), `fontSize` (80–150). Also defined there: `DISPLAY_SIZE_MIN`, `DISPLAY_SIZE_MAX`, `DISPLAY_SIZE_STEP` (10), and `clampDisplaySize`.
3. **Display size (`apps/desktop/src/main.ts`):**
   - `setZoomFactor(displaySize / 100)` runs on `did-finish-load` and after every preference save or import.
   - `before-input-event` catches Ctrl + / − / 0, saves the value (`saveDisplaySize`), and sends `leadsghr:display-size:changed` so the settings page follows.
4. **Images with fixed colours** need a dark version, shown with the `la-for-light` / `la-for-dark` classes.
5. **Dialog scrim:** `--ui-color-overlay` (the dimmed layer behind drawers and dialogs) stays the light-theme charcoal in both themes.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The app could flash the wrong theme at start-up. | The saved theme is read from preferences over IPC, which arrives after the first paint. | The last choice is remembered in localStorage and applied before the first paint (`applySavedTheme`). | `85e0c3c` |
| In dark mode, dialogs could get a light wash behind them. | The scrim took the theme's own colour. | `--ui-color-overlay` keeps the light-theme charcoal in both themes. | `4687afb` |
| The chosen theme card had a doubled border. | A border plus an outer shadow ring. | Replaced with one inset 2 px border. | `ad1a86f` |
| Display size went through three designs before the owner accepted one. | Owner design feedback. | Final design: the settings-row style with a Zoom stepper and a keyboard shortcuts row. | `d54fcbe`, `6ee6f17`, `3def569` |
| Users wanted larger text without zooming the whole window. | Display size scales everything. | A separate **Font size** setting that scales only the type through `--ui-font-scale`. | `a07cd33`, `2554c42` |
| The old fonts (Instrument Sans and Monaspace Neon) did not match the new look. | Design change. | Switched to Plus Jakarta Sans and IBM Plex Mono, loaded from the tokens file. | `db106da` |

### Growth logo (BrandLogo / BrandMark)

#### What it does

The LeadsGhr logo is the **Growth** mark: three rising bars, the first one lighter, with a green trend line, next to the word **Leads**Ghr. Inside the app it follows the light and dark themes.

#### How it is implemented

- `packages/ui/src/brand-logo.tsx`:
  - `BrandLogo` (mark and wordmark) and `BrandMark` (mark only) draw the logo as SVG from the tokens `--ui-logo-bar`, `--ui-logo-bar-soft`, and `--ui-color-primary`.
  - `MailerMark`, `TrackerMark`, and `ScraperMark` draw the extension marks for the license screens and Settings → License.
- Image files for use outside the app live directly in `public/`: `leadsghr-logo*.svg/.png`, `leadsghr-icon*`, and `leadsghr-app-icon*`.
- `node scripts/regenerate-brand-icons.mjs` renders `public/leadsghr-app-icon.svg` into `apps/desktop/resources/leadsghr-icon.png` and `.ico` (the window, taskbar, installer, setup, and uninstall icons).
- `scripts/regenerate-extension-icons.mjs` writes the extension icons from the tokens.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| Several old logo files (the purple LG monogram, `logo-leadsghr-*`, `leadsghr-logo-v1`, the sidebar SVG) were in use, and their colours could not follow a theme. | The logo was an image file in fixed colours. | The Growth logo is drawn from tokens everywhere, the PNG and SVG exports were regenerated, and the old files were deleted. | `08cbe0f` |
| The header logo badge and the sidebar logo were off-centre. | The mark kept an inherited margin and the sidebar header was not centred. | The badge centres its SVG with no margin, and the sidebar brand row is centred. | `04e406f` |

### Sidebar icons (duotone NavIcons) and navigation style

#### What it does

- Every sidebar tab has a line icon in the menu text colour with **one green accent part**. The icons follow the theme and turn with the text when an item is open.
- The open item has a soft brand background, brand-coloured text and icon, a 3 px brand bar on the left edge, and a grey chevron on the right. Other items turn light grey on hover.
- Groups that expand (Settings, Email) have a chevron that points down when closed and up when open, and slide open and closed in about 0.3 s, with no animation when reduced motion is on.
- The page list scrolls on its own with a light grey scrollbar, while the logo, search, and profile button stay in place.
- Preferences has its own full-height settings menu beside the sidebar.

#### How it is implemented

- `packages/ui/src/nav-icons.tsx`:
  - The `ICONS` map holds `{ base, accent }` path lists on a 24 px grid with a 1.8 px stroke. Paths starting with `F:` are filled.
  - Examples: Email Sending is the Mailer plane with a green upper wing; Email Tracking is the Tracker double tick with a green "opened" tick.
- Tabs are listed in `navigation` in `packages/app/src/leads-ghr-app.tsx`.
- The styles are `.la-sidebar .la-nav` and `.la-pref-nav` in `packages/ui/src/styles.css`. Hidden submenu items are `inert`.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The Email Tracking icon looked smaller than the others. | The double-tick paths used only part of the 24 px grid. | Redrawn to fill the grid (`M1.8 12.6…` / `M11 16…`). | `04e406f` |
| Sidebar icons were mixed glyphs in fixed colours. | Not recorded. | Duotone line icons drawn from tokens, plus a written rule in AGENTS.md for adding a sidebar tab. | `f339412` |
| Menus marked the open item in different ways. | Not recorded. | One owner-approved style for the main sidebar and the Preferences menu (soft background, bar, chevron), plus a slide animation for the Settings group. | `1621c93`, `ac712cc`, `3b8607f`, `fad4f75` |
| The sidebar scrolling change was first made on the wrong branch. | Not recorded. | It was moved to `feature/sidebar-navigation` and re-added there. | `69ea87d`, `0449768` |

### Preferences and import/export ("Set up in one click")

#### What it does

- **Settings → Preferences** groups the settings into Appearance, Crawler, Search (including Search timing), Email Validation, Zillow, and Updates.
- Changes are saved to `C:\LeadsGhr\data\preferences.json`.
- **Export settings** opens **Choose what to export**, where you pick whole sections or single settings. It writes `leadsghr-settings-<date-time>.json` to `C:\LeadsGhr\settings` and offers **Show in folder**.
- **Import settings** picks a JSON file and applies, one by one, every setting this version understands. Everything else keeps its current value. The result reports how many settings were applied, skipped, or ignored, so files from older or newer versions import as far as both versions agree.

#### How it is implemented

1. **`packages/schemas/src/preferences-file.ts`:**
   - `PREFERENCES_FILE_VERSION = 1`.
   - `PREFERENCE_RENAMES` is currently empty.
   - `PREFERENCE_VALUE_UPGRADES` has one entry: `zillowProfileMode`, which converts the Zillow profile options removed on 2026-11-29.
   - `PREFERENCE_SECTIONS` lists every exportable preference with a label. Every preference except `scanPublicWebsites` must appear exactly once.
   - `buildPreferencesFile` writes `{ app: 'LeadsGhr', kind: 'preferences', version, appVersion, exportedAt, preferences }`.
   - `applyPreferencesFile` accepts either a wrapped file or a bare object and applies renames and value upgrades. It checks each value against its own Zod field and then checks the combined result. It throws when nothing usable is found.
2. **IPC (`apps/desktop/src/main.ts`):**
   - `leadsghr:preferences:load` / `:save` — saves are queued so writes never overlap; `scanPublicWebsites` is always forced off; saving also applies the auto-update setting and the zoom.
   - `leadsghr:preferences:export` — at most 100 keys.
   - `leadsghr:preferences:import` — file dialog, 1 MB limit, a JSON parse error becomes a friendly message.
   - `leadsghr:preferences:show-export` — only for paths inside `C:\LeadsGhr\settings`.
3. **UI:** `packages/app/src/profile-page.tsx` (the Preferences layout, the "Set up in one click" card, and the export chooser).
4. **Tests:** `packages/schemas/tests/preferences-file.test.ts` (`pnpm --filter @leadsghr/schemas test`) covers:
   - an export carries every preference and the file version;
   - every preference is listed exactly once;
   - export writes only the chosen preferences;
   - a round trip restores the same preferences;
   - older files change only the preferences they contain;
   - newer files' unknown entries are ignored;
   - a value this version does not accept is skipped while the rest imports;
   - a bare preferences object is accepted;
   - files without usable preferences are rejected;
   - Search timing ranges and presets.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| A settings file from an older or newer version could fail completely. | The first import validated the whole file at once. | Import works one preference at a time, with renames, value upgrades, and applied / skipped / ignored counts. | `0399672` (first version `700913d`) |
| Users could only export everything. | Not recorded. | **Choose what to export** lets users pick sections or single settings. | `a446eaa` |
| Search timing number fields looked different from the other Preferences number fields. | They had their own field style. | Changed to the shared Preferences field style. | `2a8bb52` |
| Old Zillow profile-mode values in settings files would be rejected after options were removed. | The allowed values changed. | Added a value upgrade (old worker-tab and off options become the Python script; "after the location" becomes "after each page"). | `d4dbe47` |

### Profile page

#### What it does

- Shows a generated character avatar with **Generate new**, editable first name, last name, and email with **Save profile**, and a **Reset Password** block.
- The Reset Password block is **disabled**. It says password changes "will be available when Supabase sign-in is connected", but license keys replaced that sign-in plan.
- The avatar and greeting in the sidebar footer open the Profile page.

#### How it is implemented

- `packages/app/src/account-data.ts` keeps a fast copy in localStorage and saves the real copy to `C:\LeadsGhr\data\profile.json` through `leadsghr:profile:load` / `:save`. The main process validates the data with Zod (names up to 80 characters, a valid email) and queues writes so they never overlap.
- The avatar is drawn by `react-nice-avatar` from a saved seed.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The profile was lost on reinstall. | It lived only in the browser's localStorage. | It is saved to `profile.json` in the data folder, with localStorage as the start-up copy. | `632692b` |

### Dashboard

#### What it does

The Dashboard is the first page in the app and has three rows:

- **Row 1:** a **Results per month** line chart (the last 12 months of businesses and Zillow agents found) next to four bento number tiles:
  - **Businesses found** (green tile) opens Runs.
  - **With a website** opens Leads.
  - **Zillow agents** opens Zillow Scraper.
  - **CSV exports** opens Exports.
  - Each tile shows its sidebar icon.
- **Row 2:** a year activity grid in the style of GitHub's (one square per day, five green levels) next to **Top states** bars.
- **Row 3:** a **Recent runs** table (results and a completion bar; **View all** opens Runs) next to an **Activity** timeline.
- Each run and event shows the icon of where it came from: the Scraper robot, the Zillow mark, or the New Search, Pipeline, or Exports icon.
- It uses only the LeadsGhr greens and neutrals, works in light and dark themes, and stacks into one column below 1200 px.
- It refreshes every 30 seconds and whenever a run changes.
- It does **not** yet show quota usage, leads by niche, or quick actions from the original specification.

#### How it is implemented

1. **`apps/desktop/src/dashboard.ts`**, `computeDashboardStats(db)`, reads only local SQLite. Nothing is sent anywhere.
   - **Number tiles:**
     - businesses (`crawl_run_rows`), those with a website, and those with emails (from the JSON `payload`);
     - Zillow agents and profiles read (`zillow_agents`, including profiles read today);
     - exports this week and last week (`crawl_exports`);
     - results found this month and last month (businesses plus agents, counted by `first_seen_at`).
   - **Activity grid and chart:** one count per day for 365 days, then grouped into 12 months.
   - **Top states:** a business's state is the last part of its `location`. Zillow agents count toward the states of the locations they were listed in, with state abbreviations mapped to full names (`STATE_NAMES`) so both sources merge. The top 6 are shown.
   - **Recent runs:**
     - The last 6 rows of `crawl_runs`, labelled `pipeline` when `kind = 'pipeline'`, `scraper` when **`provider = 'google'`** (jobs sent to the LeadsGhr Scraper extension), and `search` otherwise.
     - Plus the last 6 rows of `zillow_coverage_runs`, with the percentage of profiles read.
     - Both lists are merged and the newest 6 are kept.
   - **Activity:** recent runs, the last 5 CSV exports, Zillow jobs, and profiles read per day (last 3 days). The newest 6 events are shown.
   - Registered as IPC `leadsghr:dashboard:stats` (`registerDashboardIpc`, which checks that the caller is a LeadsGhr window), exposed as `dashboardStats()` in `preload.ts`, and typed as `DashboardStats` / `DashboardSource` in `packages/schemas/src/index.ts`.
2. **`packages/app/src/dashboard-page.tsx`:**
   - Refreshes every 30 s (`REFRESH_MS`). Until the first summary arrives, skeleton blocks (`la-dash-bone`) fill the same layout; a failed load still shows the error text.
   - `SOURCES` maps each source to a `NavIcon` (`leads`, `crawler`, `exports`, and others) or to `ZillowMark`.
   - The styles are the `la-dash-*` rules in `packages/ui/src/styles.css`.

#### Problems we hit and how we fixed them

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The old Dashboard (metric cards, quick actions, Latest pipelines table) did not match the new bento-tile look of the extension pages. | It was built before the redesign. The owner turned down the first new designs and chose option "V3" (bento tiles in the brand theme). This choice was made before the commit and is not recorded in the repository. | Rebuilt from one SQLite summary, with bento tiles in the brand theme. The old `.la-dashboard-*` styles were removed, and CSV re-export now lives on Runs and Exports. | `415da6d` |
| Run and event rows needed to show where each result came from, and the first icons did not match the sidebar. | Not recorded. The icons were replaced before the commit. | Rows use the sidebar `NavIcon`s and per-source icons. Scraper runs are recognised by `provider = 'google'`. | `415da6d` |
| Zillow results were counted under state abbreviations ("FL") while searches used full names ("Florida"). | The two sources store states differently. | `STATE_NAMES` maps abbreviations to full names so both count toward one state. | `415da6d` |

## Documentation that no longer matches the code

Found while writing this guide; these files were not changed yet:

- `README.md` line 15 still describes Email Validation with an "Unknown" status and calls Email Spam Check a "navigation placeholder"; the code and `docs/features/D2-Email Verifier/FEATURES-D2-README.md` / `docs/email-spam-check/EMAIL_SPAM_CHECK_README.md` say otherwise.
- `docs/EMAIL_TRACKING_README.md` still says clicking a notification "opens the full settings page with that email expanded" and mentions notifications being toggled in a popup "Settings tab"; commit `fd9a6a9` removed the email report and notification clicks now open Gmail's Sent folder (`openGmailSent` in `background.ts`), and the switch is on the popup's main view. The same guide also tells the user to "extract into the same folder" for updates, while the packaging script now does that automatically.
- `docs/theme/THEME_README.md` → "Layout and components" still describes purple and lavender colours (for example "Active items use solid purple", "lavender borders"). The current theme is charcoal and green.
- `docs/icons/ICONS_README.md` still has two older paragraphs: one gives the Tracker a purple gradient, and one says "the desktop app keeps the LG monogram". Both were replaced by the charcoal-tile Tracker mark and the Growth logo.
- `docs/components/COMPONENTS_README.md` still mentions "light lavender borders, purple accents" and a "light purple" open-item style in some places.
- The disabled Reset Password block on the Profile page refers to "Supabase sign-in", which license keys replaced.
- AGENTS.md lists four license product slots, but the code also has `zillow`.

## Part 5: Windows and Linux

LeadsGhr runs on both since December 2026 (`feature/linux-support`).

| Area | Windows | Linux |
| --- | --- | --- |
| LeadsGhr folder (data, exports, extensions, settings) | `C:\LeadsGhr` | `~/LeadsGhr` (`apps/desktop/src/paths.ts`, `scripts/lib/leadsghr-files.mjs`) |
| Installer and updates | Branded `LeadsGhr-Setup.exe` web installer, auto-update | `LeadsGhr-x86_64.AppImage` (auto-updates through `latest-linux.yml`) and `LeadsGhr-amd64.deb`, built by the release workflow's `linux` job and added to the same release |
| Uninstall window | Branded window that can keep the data | None (delete the AppImage, or `sudo apt remove`); `~/LeadsGhr` stays |
| Extension builds | `scripts/package-extension.mjs` (Node, fflate for ZIPs) | Same script |
| Google Chrome | Program Files and LocalAppData | `/usr/bin/google-chrome(-stable)`, `/opt/google/chrome/chrome`, then Chromium (`chromePath` in `apps/desktop/src/maps-scan.ts`) |
| Python for Zillow profiles | LeadsGhr's own 3.14.10, or **Install Python** | The system `python3`; Preferences shows `sudo apt install python3` when it is missing |
| Terminal for the Python script | `cmd start` (Windows Terminal) | The first of `x-terminal-emulator`, `gnome-terminal`, `konsole`, `xfce4-terminal`, `xterm` found; none found: hidden |
| Closing the script's Chrome | `taskkill /T` | Its process group (`start_chrome` / `close_chrome` in the script) |
| Install LeadsGhr Zillow | fflate unpacking (`apps/desktop/src/unzip.ts`) | Same |
| License storage | Windows per-user encryption | The system keyring through Electron `safeStorage` |

| Problem | Cause | Fix | Commit |
| --- | --- | --- | --- |
| The project could not be built or packaged on Linux | Extension packaging, ZIP unpacking, and the Python download used PowerShell, `Expand-Archive`/.NET, and Windows `tar.exe` | One Node packaging script and shared helpers using fflate for ZIPs; the Python download is skipped on Linux | feature/linux-support |
| Data would go to an odd folder on Linux | Only Windows had a fixed LeadsGhr folder (others used Documents) | `~/LeadsGhr` on Linux, the same in the app and the build scripts | feature/linux-support |
| Chrome was not found on Linux | Only Windows install folders were searched | Linux paths for Google Chrome and Chromium | feature/linux-support |
| Zillow profile reading could not start or close Chrome on Linux | `cmd start`, the `py` launcher, and `taskkill` are Windows-only | Linux terminals, `python3`, and closing Chrome's process group | feature/linux-support |
| Messages and extension pages showed `C:\LeadsGhr` on Linux | Paths were written into the text | Messages use the real folder; the extensions show `~/LeadsGhr/...` when Chrome runs on Linux | feature/linux-support |
