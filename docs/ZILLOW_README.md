# Zillow Scraper

**Zillow Scraper** (sidebar, Discovery tools) opens zillow.com in its own Chrome window from LeadsGhr. This first version only opens the site; it does not read or save anything from Zillow.

## How it works

1. Open **Zillow Scraper** in the sidebar. Under the two tiles, choose **U.S. States**, then **Locations**: every incorporated city, town, village, borough, and municipality, every census-designated place (CDP), every active town or township government that is not a Census place, and every ZIP code, for each chosen state. Filter by location type, search, and select all or single locations, as on New Search.
2. Select **Start scraping** in the page header. The selected locations are saved as a **coverage run** (each one `pending`), and zillow.com opens in a fresh, signed-out Chrome with a temporary profile, the same way the Google Maps search does. The button becomes **Stop**, which closes that Chrome.
3. Each run's location statuses (completed, pending, inaccessible, with reasons) are kept in local SQLite. They are not shown on this page; `describeZillowCoverage` in `packages/schemas/src/zillow.ts` words a run's coverage so it never claims full coverage unless every location was checked, and lists inaccessible locations as gaps.

**Not built yet:** what Zillow Scraper does for each location (which Zillow pages to open and what to collect) is still to be defined, so locations stay `pending` until those steps are added.

**Settings → Preferences → Zillow → Show Chrome while using Zillow** (preference `zillowShowChrome`, on by default) decides whether that Chrome window is visible. When it is off, Chrome runs in the background with no window. The setting applies the next time Chrome opens, and it is included in **Export settings / Import settings** (section **Zillow**).

## Geographic coverage inventory

`packages/app/data/us-coverage.json` is built by `node scripts/build-us-coverage.mjs <folder>` from the US Census Bureau's official files (public domain): the 2024 Gazetteer files for counties, places, and county subdivisions, and the 2020 ZCTA-to-county relationship file. It holds 51 jurisdictions (the 50 states and DC), 3,144 counties and county-equivalents, 32,041 places (incorporated places and CDPs), 16,157 active town and township governments that are not places, and 33,782 ZIP Code Tabulation Areas: about 85,000 locations. The picker offers every kind except counties (about 82,000 locations): Zillow's agent directory has no county results, and every county page says "Sorry, we couldn't find anyone". Counties stay in the inventory file only.

Known gaps in the inventory itself:
- ZIP codes are Census ZCTAs. PO-box-only and single-business ZIP codes have no ZCTA and are not listed.
- Puerto Rico and the island areas are not included.
- A ZCTA that crosses a state line is listed under each state it touches.

Coverage runs are stored in local SQLite (`zillow_coverage_runs`, `zillow_coverage_items`, both with an `id` column; one row per location per run), never sent anywhere.

## Code

- `apps/desktop/src/zillow.ts`: launches and closes the Chrome (`leadsghr:zillow:launch`, `:close`, `:status`; status changes are sent as `leadsghr:zillow:status`). Uses `chromePath()` from `maps-scan.ts`.
- `apps/desktop/src/zillow-coverage.ts`: coverage runs (`leadsghr:zillow-coverage:start`, `:latest`).
- `packages/app/src/zillow-coverage-picker.tsx`: the states and locations picker and the coverage report.
- `packages/app/src/zillow-page.tsx`: the page (bento tiles). The first tile shows a picture of a Chrome window at zillow.com laid out like the site's home page (menu, mark, Sign in, a left rail, a light grey block for the large picture, and a panel), drawn with placeholder shapes, not Zillow's photos or copy.
- `packages/app/src/zillow-mark.tsx`: Zillow's house mark (without the wordmark) from the logo file the owner supplied, in Zillow's blue, used for the tab and the picture.

## Limits

- Collecting listings from Zillow is not implemented. Zillow's `robots.txt` and terms of use restrict automated access, and AGENTS.md rule 5 requires following `robots.txt`; reading Zillow pages would need its own owner decision first.
- Google Chrome must be installed in a standard location.
