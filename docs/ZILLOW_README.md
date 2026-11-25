# Zillow Scraper

**Zillow Scraper** (sidebar, Discovery tools) opens zillow.com in its own Chrome window from LeadsGhr. This first version only opens the site; it does not read or save anything from Zillow.

## How it works

1. Open **Zillow Scraper** in the sidebar and select **Launch Zillow** in the page header.
2. LeadsGhr starts Google Chrome with a fresh, signed-out profile in a temporary folder, the same way the Google Maps search does, and opens `https://www.zillow.com/`.
3. The header button becomes **Close Zillow**. Closing Chrome (or LeadsGhr) removes the temporary profile. One Zillow Chrome runs at a time.

**Settings → Preferences → Zillow → Show Chrome while using Zillow** (preference `zillowShowChrome`, on by default) decides whether that Chrome window is visible. When it is off, Chrome runs in the background with no window. The setting applies the next time you launch Zillow, and it is included in **Export settings / Import settings** (section **Zillow**).

## Code

- `apps/desktop/src/zillow.ts`: launches and closes the Chrome (`leadsghr:zillow:launch`, `:close`, `:status`; status changes are sent as `leadsghr:zillow:status`). Uses `chromePath()` from `maps-scan.ts`.
- `packages/app/src/zillow-page.tsx`: the page (bento tiles). The first tile shows a picture of a Chrome window at zillow.com laid out like the site's home page (menu, mark, Sign in, a left rail, a light grey block for the large picture, and a panel), drawn with placeholder shapes, not Zillow's photos or copy.
- `packages/app/src/zillow-mark.tsx`: Zillow's house mark (without the wordmark) from the logo file the owner supplied, in Zillow's blue, used for the tab and the picture.

## Limits

- Collecting listings from Zillow is not implemented. Zillow's `robots.txt` and terms of use restrict automated access, and AGENTS.md rule 5 requires following `robots.txt`; reading Zillow pages would need its own owner decision first.
- Google Chrome must be installed in a standard location.
