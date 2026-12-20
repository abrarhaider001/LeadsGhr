# Feature implementation status

Snapshot: 2026-11-30 (previous snapshot 2026-11-09). This compares the original feature guides with the active Electron desktop source and the four Chrome extensions. A partial status means a usable slice exists, but the guide is not fully met. A1 is implemented for the current desktop local-search flow; its historical account-sync and named-profile integrations remain with A5. G6 (accounts, billing, plans) was replaced by license keys.

Since the previous snapshot, the product gained four Chrome extensions that work beside the desktop app (LeadsGhr Mailer, LeadsGhr Tracker, LeadsGhr Scraper, LeadsGhr Zillow), license keys, the Zillow Scraper, the Windows installer with auto-update, light and dark themes, preferences import and export, and the new Dashboard. They are listed under [Products outside the original guides](#products-outside-the-original-guides). How each built feature works, and the problems fixed along the way, is in [Implemented functionality, problems, and fixes](../IMPLEMENTED_FUNCTIONALITY_README.md).

## Needed or not needed (owner review, 2026-11-30)

The owner confirmed that the functionality they want is built. Each feature below is marked **Needed** (keep it) or **Not needed** (a candidate to remove). These marks are the proposed split for the owner to confirm before anything is deleted:

- **Needed** keeps what is built today. The "remaining work" listed for a Needed feature is not planned unless the owner asks for it.
- **Not needed** covers every guide that was never started, plus D3 (phone validation is already covered by C4's phone parsing) and D4 (the unused quickScore utility). Removing them means deleting their `docs/features/<code>-<name>/` folders and these rows; for A5 and G5 also the placeholder **Profiles** and **Compliance** sidebar pages; for D4 the unused quickScore code.
- The ten original extension guides (X1–X10) are **Not needed**: the four built extensions replace them.

| Needed? | Count |
| --- | ---: |
| Needed | 24 desktop guides + 7 products |
| Not needed | 20 desktop guides + the Profiles and Compliance pages + X1–X10 |

| Status (44 desktop guides) | Count |
| --- | ---: |
| Implemented for desktop local flow | 1 |
| Partially implemented on desktop | 24 |
| Not implemented on desktop | 18 |
| Replaced by another design | 1 |
| Original extension guides still future work (X1–X10) | 10 |

## Desktop features

| Feature | Status | Needed? | Current coverage and remaining work |
| --- | --- | --- | --- |
| [A1: Niche Library](A1-Niche%20Library/FEATURES-A1-README.md) | Implemented for desktop local flow | Needed | Bundled packs, category page, editable terms, merge preview, local persistence, expanded search queries and result deduplication. Named profiles belong to A5. |
| [A2: Custom Niche Builder and Keyword Expansion](A2-Custom%20Niche%20Builder%20and%20Keyword%20Expansion/FEATURES-A2-README.md) | Partial | Needed | Custom niches can be added and selected on New Search; local synonym expansion is missing. |
| [A3: Geo Targeting](A3-Geo%20Targeting/FEATURES-A3-README.md) | Partial | Needed | New Search and Pipeline choose states and locations. Zillow Scraper chooses U.S. places, towns, CDPs and ZIP codes per state from a local inventory (counties left out). Radius search and wider geography are missing. |
| [A4: Filter Engine](A4-Filter%20Engine/FEATURES-A4-README.md) | Not implemented | **Not needed** | No pre/post crawl filter rule engine. |
| [A5: Saved Search Profiles and Templates](A5-Saved%20Search%20Profiles%20and%20Templates/FEATURES-A5-README.md) | Not implemented | **Not needed** | No runnable saved search profiles; the **Profiles** page is a placeholder. New Search remembers the last choices only. |
| [A6: Dry Run and Yield Estimator](A6-Dry%20Run%20and%20Yield%20Estimator/FEATURES-A6-README.md) | Not implemented | **Not needed** | No sampling-based yield estimator. |
| [B1: Search Engine Discovery](B1-Search%20Engine%20Discovery/FEATURES-B1-README.md) | Not implemented | **Not needed** | No general web-search discovery pipeline. (Google Search's business list is read as a map-style source; see B2.) |
| [B2: Map Listings Adapter](B2-Map%20Listings%20Adapter/FEATURES-B2-README.md) | Partial | Needed | Google Maps results (with full scrolling) and, when turned on, Google Search's business list stream into a saved local run with a Source column. LeadsGhr Scraper runs the same searches in the user's own Chrome. Stops at any captcha or consent page. Full field coverage and other map sources are missing. |
| [B3: Public Directory Adapters](B3-Public%20Directory%20Adapters/FEATURES-B3-README.md) | Partial | Needed | One directory: Zillow's public real estate agent directory (Zillow Scraper with the LeadsGhr Zillow extension), all results pages per location plus each agent's profile summary. Other directories are missing. |
| [B4: Open Map Data Importer](B4-Open%20Map%20Data%20Importer/FEATURES-B4-README.md) | Not implemented | **Not needed** | No offline OpenStreetMap importer. |
| [B5: Professional Network Company Pages (Browser Extension, Assisted Mode)](B5-Professional%20Network%20Company%20Pages%20%28Browser%20Extension%2C%20Assisted%20Mode%29/FEATURES-B5-README.md) | Not implemented | **Not needed** | Assisted professional-network capture is not built. |
| [B6: Social Public Pages Reader](B6-Social%20Public%20Pages%20Reader/FEATURES-B6-README.md) | Not implemented | **Not needed** | Social links are discovered, but public social page details are not read. |
| [B7: Associations, Chambers and Licence Registries](B7-Associations%2C%20Chambers%20and%20Licence%20Registries/FEATURES-B7-README.md) | Not implemented | **Not needed** | No association, chamber or registry adapters. |
| [B8: Bring Your Own List](B8-Bring%20Your%20Own%20List/FEATURES-B8-README.md) | Not implemented | **Not needed** | No list import and enrichment flow (Email Filtering and Email Validation import address lists only). |
| [C1: Website Crawler](C1-Website%20Crawler/FEATURES-C1-README.md) | Partial | Needed | Pipeline crawls each found website from a saved, resumable URL queue (contact pages first, same-site links, workers alongside the search, pause while offline). The Crawler tab remains an unsaved test. Sitemaps and per-site page budgets are missing. |
| [C2: Contact Page Detector](C2-Contact%20Page%20Detector/FEATURES-C2-README.md) | Partial | Needed | Same-site links and common contact paths are found and crawled first; ranking, sitemaps and multilingual detection are missing. |
| [C3: Email Extractor](C3-Email%20Extractor/FEATURES-C3-README.md) | Partial | Needed | Page text, mailto links, script-added, hidden and protected emails are found; structured-data extraction is missing. |
| [C4: Phone Extractor and Normaliser](C4-Phone%20Extractor%20and%20Normaliser/FEATURES-C4-README.md) | Partial | Needed | tel links are parsed with libphonenumber-js; Maps and Zillow phones are saved as shown. Body-text phone extraction and type classification are missing. |
| [C5: Address Parser and Geocoder](C5-Address%20Parser%20and%20Geocoder/FEATURES-C5-README.md) | Not implemented | **Not needed** | No address parser or offline geocoder. |
| [C6: Social Profile Finder](C6-Social%20Profile%20Finder/FEATURES-C6-README.md) | Partial | Needed | Common social links are found in page anchors; structured sameAs and full platform coverage are missing. |
| [C7: Company Profile Builder](C7-Company%20Profile%20Builder/FEATURES-C7-README.md) | Not implemented | **Not needed** | No company profile synthesis. |
| [C8: Structured Data Reader](C8-Structured%20Data%20Reader/FEATURES-C8-README.md) | Not implemented | **Not needed** | No JSON-LD, microdata or RDFa reader. |
| [D1: Deduplication and Entity Resolution](D1-Deduplication%20and%20Entity%20Resolution/FEATURES-D1-README.md) | Partial | Needed | Results are deduplicated per run, and Zillow agents once by profile link across locations; fuzzy company resolution and review are missing. |
| [D2: Email Verifier](D2-Email%20Verifier/FEATURES-D2-README.md) | Partial | Needed | Email Validation runs a local pipeline (syntax, DNS, MX, SMTP, disposable, role-based, catch-all) with confidence scores, up to 50,000 addresses per run, parallel mail servers, Retry soft and CSV export. Ownership OTP and paid API fallback remain out of scope. |
| [D3: Phone Validator](D3-Phone%20Validator/FEATURES-D3-README.md) | Partial | **Not needed** | Telephone parsing validates extracted tel links; a full number-validation workflow and flags are missing. |
| [D4: Lead Scoring](D4-Lead%20Scoring/FEATURES-D4-README.md) | Partial | **Not needed** | A simple quickScore utility exists; weighted lead scoring is not wired into the lead workflow. |
| [D5: Source Tracking and Confidence](D5-Source%20Tracking%20and%20Confidence/FEATURES-D5-README.md) | Not implemented | **Not needed** | Rows record their source (Maps, Google Search, Zillow) but there is no field-level source and confidence record. |
| [E1: Live Excel Export](E1-Live%20Excel%20Export/FEATURES-E1-README.md) | Not implemented | **Not needed** | No live Excel workbook output. |
| [E2: Multi-format Export](E2-Multi-format%20Export/FEATURES-E2-README.md) | Partial | Needed | CSV only: Pipeline exports filtered emails automatically; Runs and Exports re-export saved rows; Scraper Results and Zillow Scraper export their tables to `C:\LeadsGhr\exports`. JSON, VCF, Excel, presets and column controls are missing. |
| [E3: Database and Run History](E3-Database%20and%20Run%20History/FEATURES-E3-README.md) | Partial | Needed | SQLite in `C:\LeadsGhr\data` stores runs, query checkpoints, the Pipeline URL queue, rows, export history, Scraper jobs, and Zillow coverage runs and agents, for resume and re-export. Run comparison and full provenance are missing. |
| [E4: Excel Template Designer](E4-Excel%20Template%20Designer/FEATURES-E4-README.md) | Not implemented | **Not needed** | No Excel template designer. |
| [F1: Job Queue and Scheduler](F1-Job%20Queue%20and%20Scheduler/FEATURES-F1-README.md) | Partial | Needed | Pipeline's website queue is persisted and resumable with pause and resume; extension jobs are queued through data-folder files. Scheduled (timed) runs are missing. |
| [F2: Proxy Pool Manager](F2-Proxy%20Pool%20Manager/FEATURES-F2-README.md) | Not implemented | **Not needed** | No proxy pool manager (not planned; runs use the user's own IP). |
| [F3: Politeness Engine and robots.txt](F3-Politeness%20Engine%20and%20robots.txt/FEATURES-F3-README.md) | Partial | Needed | Robots checks (Zillow's cached for 24 hours), polite delays, Search timing presets and Zillow timing preferences exist; centralized concurrency and crawl-delay handling are missing. |
| [F4: Resilience Layer](F4-Resilience%20Layer/FEATURES-F4-README.md) | Partial | Needed | Timeouts, redirect limits, waiting for the internet, a 10-second website lookup limit, retried data-folder saves, and continuing past one failed location or website. Full retry/backoff policy is missing. |
| [F5: Challenge and Block Policy](F5-Challenge%20and%20Block%20Policy/FEATURES-F5-README.md) | Partial | Needed | Maps, Google Search, LeadsGhr Scraper and LeadsGhr Zillow stop at a captcha, consent, "unusual traffic" or Press & Hold page with the reason shown; a blocked website is skipped while the Pipeline continues. A per-source block dashboard is missing. |
| [F6: Logging and Monitoring](F6-Logging%20and%20Monitoring/FEATURES-F6-README.md) | Not implemented | **Not needed** | No structured request log or health-monitoring panel. |
| [G1: Dashboard](G1-Dashboard/FEATURES-G1-README.md) | Partial | Needed | Local SQLite summary: monthly results chart, bento number tiles, year activity grid, top states, recent runs, and an activity timeline with each source's icon (New Search, Pipeline, LeadsGhr Scraper, Zillow, Exports). A skeleton of that layout shows while the summary loads. Quota usage and leads by niche are not shown. |
| [G2: Live Run Console](G2-Live%20Run%20Console/FEATURES-G2-README.md) | Partial | Needed | Live result streaming for New Search and Pipeline, the Pipeline queue table, and live Scraper and Zillow job status; a full speed and ETA console is missing. |
| [G3: Lead Table Workspace](G3-Lead%20Table%20Workspace/FEATURES-G3-README.md) | Partial | Needed | Shared results table with search and paging (Leads, New Search, Scraper Results, Zillow), Zillow result-field preferences; editing, tagging and advanced grid tools are missing. |
| [G4: Outreach Segments and Templates](G4-Outreach%20Segments%20and%20Templates/FEATURES-G4-README.md) | Partial | Needed | Desktop **Email Templates** saves plain or HTML templates in the Mailer data folder; **LeadsGhr Mailer** sends them through Gmail to CSV or Excel recipients with ranges and pacing; **Email Spam Check** scores drafts locally. Segment builder and mail-merge export are missing. See [Email Sending](../EMAIL_SENDING_README.md). |
| [G5: Compliance Center](G5-Compliance%20Center/FEATURES-G5-README.md) | Not implemented | **Not needed** | The **Compliance** page is a placeholder; no suppression list or compliance controls. |
| [G6: Accounts, Billing and Plans](G6-Accounts%2C%20Billing%20and%20Plans/FEATURES-G6-README.md) | Replaced | Needed | License keys instead of accounts (no sign-up): each key has name, email, and one access role (`license_keys.access_role_id`); owner creates the first admin in Supabase; admins create more users from **Settings → Users**; one activation per product (desktop, Mailer, Tracker, Scraper, Zillow); license screen at every entry point; encrypted local storage; check at every start with 7 offline days; **Settings → License** shows role and licensed-to. **Settings → Pricing** and **Settings → Roles and permissions** (owner only) list Basic, Expert, Enterprise, and Custom, and the Owner, Admin, Organization, and User roles. The chosen plan is saved on this computer and caps how many users an organization can add. The app does not take a card payment. |
| [G7: Settings and Team](G7-Settings%20and%20Team/FEATURES-G7-README.md) | Partial | Needed | Preferences for Appearance (light, dark or Match Windows; display and font size), Crawler, Search and Search timing, Zillow, Email Validation and updates, with JSON import and export (choose sections). Profile page. **Settings → Users** lets the owner, and an organization up to its plan seat limit, create and revoke keys (name, email, role, expiry). **Settings → Pricing** chooses the plan. **Settings → Roles and permissions** lists roles, including Admin, and stores Read, Add, Update, and Delete for every screen in Supabase (`supabase/migrations/0009_access_roles.sql`). **Settings → Users** chooses a role from that list. Signing in loads that person's role (`my_role`) so a custom role is not widened to the built-in User role. Broader organisation settings remain missing. |

## Products outside the original guides

| Product | Status | Needed? | Current coverage and remaining work |
| --- | --- | --- | --- |
| [LeadsGhr Mailer](../EMAIL_SENDING_README.md) (`apps/mailer-extension`) | Built | Needed | Gmail sending extension: saved templates, CSV or Excel recipients, Start/End ranges, delays, Pause/Resume/Stop; templates and preferences in its `data` folder. Not on the Chrome Web Store. |
| [LeadsGhr Tracker](../EMAIL_TRACKING_README.md) (`apps/extension`) | Built, live check pending | Needed | Gmail open tracking with ticks on Sent rows and conversations, reply tracking, a per-email report and notifications. Real recipient image-load counts need the Supabase migrations and the public pixel function deployed; not yet manually verified against Gmail. |
| [LeadsGhr Scraper](../SCRAPER_README.md) (`apps/scraper-extension`) | Partial | Needed | Runs New Search's searches on Google Search's business list in the user's Chrome, one business at a time with website look-up, and the desktop app imports each saved business (Jobs table, Scraper Results, CSV). Bundled in the installer. A full run in a normal everyday Chrome profile is still to be confirmed. |
| [Zillow Scraper and LeadsGhr Zillow](../ZILLOW_README.md) (`apps/zillow-extension`) | Partial (research use) | Needed | City and ZIP picker, coverage runs, every results page per location, "couldn't find anyone" locations marked checked, agent profiles read by the extension or by the bundled Python script in batches, Jobs table, results table with field preferences and CSV. A location Zillow cuts off at 375 agents (25 pages) continues with that location's public name, price, specialty, and language searches. Stops at Zillow's Press & Hold check. Bundled in the installer from 0.1.15 (**Install LeadsGhr Zillow** on the page); LeadsGhr ships its own portable Python 3.14 for the profile script, so users install nothing. Remaining: large multi-state runs not yet tested; agents whose names never appear in those narrower searches can still be missed; Zillow's Terms of Use risk accepted by the owner for research. |
| Licensing | Built | Needed | See G6. Admin commands run in the Supabase SQL editor. |
| Installer, updates and data folder | Built | Needed | Branded web installer and uninstaller (keeps `C:\LeadsGhr` unless asked), GitHub Release on every push to `main`, in-app update banner and auto-update, data in `C:\LeadsGhr\data`. The installer is unsigned. |
| Linux support | Built | Needed | The desktop app and the four extensions run on Linux (`~/LeadsGhr`, system Chrome and `python3`, AppImage and .deb in every release). Windows-only: setup and uninstall windows, bundled Python, Install Python. See Part 5 of the implementation guide. |
| Email Filtering, Email Spam Check | Built | Needed | Local address-list filtering with CSV export; local spam-phrase scoring of a draft. |
| Profiles, Compliance pages | Not implemented | **Not needed** | Sidebar placeholders (see A5 and G5). |

## Original Chrome extension guides (**Not needed**)

The four extensions above are separate products and replace this original extension feature set. None of these was built, and all ten are marked **Not needed**:

- [X1: Extension Shell, Side Panel and Login](X1-Extension%20Shell%2C%20Side%20Panel%20and%20Login/FEATURES-X1-README.md)
- [X2: One-Click Site Scan](X2-One-Click%20Site%20Scan/FEATURES-X2-README.md)
- [X3: Page Data Capture (Assisted)](X3-Page%20Data%20Capture%20%28Assisted%29/FEATURES-X3-README.md)
- [X4: Batch Domain Scan Queue](X4-Batch%20Domain%20Scan%20Queue/FEATURES-X4-README.md)
- [X5: Local Lead List and Dedupe](X5-Local%20Lead%20List%20and%20Dedupe/FEATURES-X5-README.md)
- [X6: Quick Verify](X6-Quick%20Verify/FEATURES-X6-README.md)
- [X7: Export in the Browser (CSV and Excel)](X7-Export%20in%20the%20Browser%20%28CSV%20and%20Excel%29/FEATURES-X7-README.md)
- [X8: Sync with the Main Website](X8-Sync%20with%20the%20Main%20Website/FEATURES-X8-README.md)
- [X9: Compliance Guard in the Extension](X9-Compliance%20Guard%20in%20the%20Extension/FEATURES-X9-README.md)
- [X10: Lite Filters and Quick Score](X10-Lite%20Filters%20and%20Quick%20Score/FEATURES-X10-README.md)

## How this was checked

Reviewed the 54 feature guides against active code in `apps/desktop/src`, `packages/app/src`, the shared packages, and the four extension folders, plus the commit history since 2026-11-09. Historical web/server requirements were interpreted in the context of the desktop-only product decision. This is a source audit; it does not claim every flow has been manually exercised end to end.
