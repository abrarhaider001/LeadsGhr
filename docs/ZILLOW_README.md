# Zillow Scraper

**Zillow Scraper** (sidebar, Discovery tools) collects the real estate agents listed in Zillow's public agent directory for U.S. locations you choose. The desktop app chooses the locations and shows the results; the browsing happens in **LeadsGhr Zillow**, a Chrome extension in your own Chrome profile (`apps/zillow-extension`), the same way LeadsGhr Scraper works for Google. Agents are saved in local SQLite and shown in a results table like New Search's, with search and **Export CSV**. Every results page of each location is read; agent profiles are not opened yet.

**Why an extension:** in testing (2026-11-26) a Chrome controlled from the desktop app (DevTools) was shown Zillow's Press & Hold page on the second results page every time, whether it clicked Next page or opened `?page=2` by address, and plain HTTP requests got 403 even on the first page. The same steps run from an extension in a normal Chrome profile went through pages 1–6 of Abbeville, AL with no check page. Earlier versions of this page opened their own Chrome; that, and its **Show Chrome while using Zillow** preference (`zillowShowChrome`), were removed. Settings files that still contain `zillowShowChrome` import without it.

## Install LeadsGhr Zillow (once)

1. Build it: `pnpm.cmd build:zillow-extension` (`scripts/package-zillow-extension.ps1`). It writes `C:\LeadsGhr\extensions\leadsghr-zillow.zip` and the ready-to-load folder `C:\LeadsGhr\extensions\leadsghr-zillow\` (its `data` folder is kept on every rebuild). A production build also writes `apps/zillow-extension/leadsghr-zillow.zip`; a `LEADSGHR_MODE=local` build skips the license screen and leaves that ZIP unchanged.
2. Use a Chrome profile kept for this, not your everyday one.
3. In that profile open `chrome://extensions`, turn on **Developer mode**, select **Load unpacked**, and choose `C:\LeadsGhr\extensions\leadsghr-zillow`. After a rebuild, select **Reload** (always the same folder, so Chrome keeps the extension's ID).
4. The extension's first screen asks for a license key with a free **Zillow** slot (product `zillow`).
5. Open its page (the toolbar icon → **Open page**, or **Set up** on the popup's data folder notice), select **Choose folder**, and choose `C:\LeadsGhr\extensions\leadsghr-zillow\data`. The desktop app and the extension exchange everything through this folder.

## How it works

1. Open **Zillow Scraper** in the sidebar and select **Start scraping**. Choose **U.S. States**, then **Locations**: every incorporated city, town, village, borough, and municipality, every census-designated place (CDP), every active town or township government that is not a Census place, and every ZIP code, for each chosen state (no counties, see below). Filter by location type, search, and select all or single locations, as on New Search.
2. Select **Start** in the page header. The selected locations are saved as a **coverage run** (each one `pending`). Zillow's `robots.txt` is checked (read once and reused for 24 hours; a disallowed page is marked inaccessible), and a **job** is added to `jobs.json` in the extension's data folder with each location's agent page address and the pauses from **Preferences → Zillow → Zillow timing**. The page switches to the results view, which says **Waiting for LeadsGhr Zillow** until the extension starts.
3. In Chrome, click the LeadsGhr Zillow icon. The popup, laid out like LeadsGhr Scraper's, has a **Job** dropdown (newest first), Location n of m with the page and time, agents / with agents / no agents, the status line, and **Start scraping** (then **Pause**, or **Resume scraping**) with a square **Stop**. Its page (the gear) shows the data folder, every job (pick one with its radio button, or remove it from the list; the desktop keeps its agents), and the picked job with its controls, counts, and **Locations** table (each location's Zillow page, status: Waiting, Reading page n, Done, Paused here, Stopped by Zillow, and agents). The run happens on that page, which must stay open; Start in the popup opens it in the background when needed.
4. For each location, one at a time, the extension:
   - opens the location's agent page by its address in a new tab of that window: `https://www.zillow.com/professionals/real-estate-agent-reviews/<name>-<state>/` for a place or town (the Census type word is dropped: "Abbeville city" → `abbeville-al`), or `…/<ZIP>/` for a ZIP code;
   - waits about 8 seconds and reads the page once (again every 3 seconds if it is still loading);
   - **"Sorry, we couldn't find anyone"**: saves the location as having no agents and moves on;
   - **agents listed**: reads the agent cards on the page (name, brokerage, team or single agent, rating, number of reviews, price range, sales in the last 12 months, sales in that location; the "Connect with a local agent" advert is skipped), saves them at once, scrolls down until Zillow's page numbers are in view, and, if Zillow's **Next page** button is not disabled, waits the **Pause between results pages** and opens the next page by its address (`?page=2`, `?page=3` …, limit 100 pages);
   - **Zillow's Press & Hold page**: saves what it has and stops with **Stopped by Zillow**, without trying to get past it. **Continue** later starts that location again from its first page;
   - closes the tab, waits the **Pause between locations**, and opens the next location.
   It never signs in, and never fills in or submits anything.
5. The desktop app watches the data folder and imports each saved page within about a second (and checks every 20 seconds as a fallback): each agent is saved once, by Zillow profile link, with the location it was listed in; a finished location is marked `completed` (with "N agents found" and how many agents and pages were read, or "No agents listed"), and a page that showed neither agents nor the no-results message is marked `inaccessible`.
6. The results view (back button **Zillow Scraper**) shows the run state with the current location, the extension's status line and the counts, then the agent count, a search box (name, brokerage, location), and **Export CSV** above the shared table, with the New Search Locations pager under it (previous and next arrows, page numbers, **Results per page** 25, 50, or 100 with 50 first, and "1-50 of N"). Columns: #, Agent, Brokerage, Type (Agent or Team), Rating (with reviews), Price range, Sales (12 mo), Listed in (every location of the run the agent was listed in), and Zillow profile (opens in your browser). **Export CSV** writes `C:\LeadsGhr\exports\zillow-agents-<date-time>.csv` (UTF-8, the table's columns plus first seen time) and offers **Show in folder**. The page itself, like the LeadsGhr Scraper page, shows a **Jobs** table under the two tiles: every job sent to the extension, newest first (removed ones left out), with its status (Not started, Running, Paused, Stopped, Stopped by Zillow, Finished; the extension's last message on hover), locations checked of the total, agents saved, and **Open results** (`leadsghr:zillow:list-jobs`; refreshed every 5 seconds and whenever the extension saves). Every saved job is imported, not only the newest. `describeZillowCoverage` in `packages/schemas/src/zillow.ts` words a run's coverage so it never claims full coverage unless every location was checked, and lists inaccessible locations as gaps.

**Settings → Preferences → Zillow → Zillow result fields** decides which columns the results table shows, like **Search result fields** for New Search: Agent or team name (`zillowFieldAgent`), Brokerage (`zillowFieldBrokerage`), Type (`zillowFieldType`), Rating and reviews (`zillowFieldRating`), Price range (`zillowFieldPriceRange`), Sales in the last 12 months (`zillowFieldSales`), Listed in (`zillowFieldListedIn`), and Zillow profile link (`zillowFieldProfile`). By default Agent, Rating, Price range, and Zillow profile are shown, and Brokerage, Type, Sales, and Listed in are hidden (owner's choice, 2026-11-27). The # column is always shown. Every field is still saved, and **Export CSV** still writes every column. They are in **Export settings / Import settings** (section **Zillow**).

**Settings → Preferences → Zillow → Zillow timing** has **Pause between results pages** (preference `zillowPagePauseSec`, 10–120 seconds, default 20) and **Pause between locations** (`zillowLocationPauseSec`, 15–300 seconds, default 30). Each pause varies at random by up to a quarter either way, never below the lowest value. They are saved with each job when it is sent, so changing them later does not affect jobs already sent. Both are in **Export settings / Import settings** (section **Zillow**).

**Not built yet:** opening each agent's profile for phone, email, office address, website, and social links; a **Download extension ZIP** button in the app (build it from source for now).

## Files (the data folder)

`C:\LeadsGhr\extensions\leadsghr-zillow\data\` (kept by every rebuild):

| File | Written by | Contents |
| --- | --- | --- |
| `jobs.json` | Desktop app | The jobs, newest first (up to 50): each job's run, its locations (key, label, agent page address), and pauses |
| `progress/<jobId>.json` | Extension | Where the job is (location index) and its state: running, waiting, stopped, blocked (by Zillow), finished |
| `jobs-removed.json` | Extension | Ids of jobs removed from the extension's list (the desktop skips them too) |
| `results/<jobId>/<index>.json` | Extension | One location: outcome (agents, none, blocked, unknown), "N agents found", pages read, whether it is complete, and the agent cards |

The formats are in `packages/schemas/src/zillow.ts` (`zillowJobSchema`, `zillowExtProgressSchema`, `zillowExtResultSchema`), tested in `packages/schemas/tests/zillow.test.ts`. The desktop only accepts agent page addresses on `https://www.zillow.com/professionals/real-estate-agent-reviews/` and results for locations of the job's own run.

## Geographic coverage inventory

`packages/app/data/us-coverage.json` is built by `node scripts/build-us-coverage.mjs <folder>` from the US Census Bureau's official files (public domain): the 2024 Gazetteer files for counties, places, and county subdivisions, and the 2020 ZCTA-to-county relationship file. It holds 51 jurisdictions (the 50 states and DC), 3,144 counties and county-equivalents, 32,041 places (incorporated places and CDPs), 16,157 active town and township governments that are not places, and 33,782 ZIP Code Tabulation Areas: about 85,000 locations. The picker offers every kind except counties (about 82,000 locations): Zillow's agent directory has no county results, and every county page says "Sorry, we couldn't find anyone". Counties stay in the inventory file only.

Known gaps in the inventory itself:
- ZIP codes are Census ZCTAs. PO-box-only and single-business ZIP codes have no ZCTA and are not listed.
- Puerto Rico and the island areas are not included.
- A ZCTA that crosses a state line is listed under each state it touches.

Coverage runs and agents are stored in local SQLite, never sent anywhere: `zillow_coverage_runs`, `zillow_coverage_items` (one row per location per run), `zillow_agents` (one row per agent, unique by `profile_url`, updated with the latest card), and `zillow_agent_locations` (which agent was listed in which location of which run, with the sales in that location; unique per agent, run, and location). Every table has an `id` column. The tables are created when the app starts; existing data is unchanged.

## Code

- `apps/zillow-extension/`: LeadsGhr Zillow. `src/engine.ts` runs a job (tabs, reading, scrolling, paging, saving); `src/settings.tsx` is its page (data folder, jobs, Start / Continue / Stop); `src/popup.tsx` the toolbar popup; `src/data-folder.ts` reads and writes the data folder (File System Access, as in LeadsGhr Scraper); `src/state.ts` the run state in `chrome.storage.local`; `src/background.ts` the license check at browser start. Its icon (Zillow's house mark in white on a brand-green tile, option Q15) is generated by `scripts/regenerate-extension-icons.mjs`.
- `apps/desktop/src/zillow.ts`: the desktop side. `leadsghr:zillow:launch` (with the coverage run's `runId`) writes the job; the data folder is watched and synced; `:status` and the `leadsghr:zillow:status` message carry the progress.
- `packages/schemas/src/zillow.ts`: location addresses (`zillowAgentDirectoryUrl`), the card reader (`parseZillowAgentCard`), the page classifier (`classifyZillowResultsPage`), the timing limits, the data folder formats, and the progress type.
- `apps/desktop/src/zillow-coverage.ts`: coverage runs (`leadsghr:zillow-coverage:start`, `:latest`), saving agents (`saveCards`), and the results (`leadsghr:zillow:agents`, `:export`, `:show-export`).
- `packages/app/src/zillow-page.tsx`, `zillow-coverage-picker.tsx`, `zillow-results-view.tsx`: the page (bento tiles: a picture of zillow.com drawn with placeholder shapes, and the install steps), the picker, and the results table. The CSV columns are `zillowAgentsToCsv` in `packages/export`.
- `packages/app/src/zillow-mark.tsx`: Zillow's house mark (without the wordmark) in Zillow's blue, used for the sidebar tab, the picture, and the Zillow slot on the License page.
- License: product `zillow` in `packages/license/src/index.ts` (`LICENSE_PRODUCTS`) and `supabase/functions/license/index.ts` (`PRODUCTS`). No database change is needed (product names are not restricted in SQL); the Edge Function change goes live when it is pushed and deployed.

## Limits

- Zillow's `robots.txt` allows the agent directory and profile pages for all crawlers; it is checked at most once a day and every address is checked against it. Zillow's Terms of Use restrict automated access; the owner decided to read the public agent directory for a research program (2026-11-26). LeadsGhr Zillow never signs in, never fills in or submits a contact form, and stops at Zillow's check page.
- Zillow may still show its Press & Hold page, especially on long jobs; run large jobs in parts and at different times.
- The run continues only while the extension's page stays open; closing it stops the run (Continue later).
