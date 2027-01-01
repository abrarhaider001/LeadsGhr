import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeZillowCoverage, parseZillowLocationKey, zillowLocationKey } from '../src/index'

test('location keys round-trip, including names with a separator', () => {
  const key = zillowLocationKey('MA', 'subdivision', 'Acton town')
  assert.deepEqual(parseZillowLocationKey(key), { key, state: 'MA', kind: 'subdivision', name: 'Acton town' })
  assert.equal(parseZillowLocationKey('MA|city|Boston'), null)
  assert.equal(parseZillowLocationKey('XYZ|zip|02108'), null)
})

test('coverage is never reported as complete while locations are pending or inaccessible', () => {
  assert.match(describeZillowCoverage({ total: 10, pending: 3, completed: 6, inaccessible: 1 }), /7 of 10 .*not complete: 3 pending, 1 inaccessible/)
  assert.match(describeZillowCoverage({ total: 10, pending: 0, completed: 8, inaccessible: 2 }), /2 were inaccessible; they are coverage gaps/)
  assert.equal(describeZillowCoverage({ total: 3, pending: 0, completed: 3, inaccessible: 0 }), 'All 3 selected locations were checked.')
  // 999 of 1000 rounds down, never up to 100%.
  assert.match(describeZillowCoverage({ total: 1000, pending: 1, completed: 999, inaccessible: 0 }), /\(99\.9%\)/)
})

test('Zillow agent directory addresses drop the Census type word', async () => {
  const { zillowAgentDirectoryUrl, zillowPlaceName } = await import('../src/zillow')
  assert.equal(zillowPlaceName('Abbeville city'), 'Abbeville')
  assert.equal(zillowPlaceName('Abanda CDP'), 'Abanda')
  assert.equal(zillowPlaceName('Nashville-Davidson metropolitan government (balance)'), 'Nashville-Davidson')
  assert.equal(zillowPlaceName('Lake of the Woods town'), 'Lake of the Woods')
  assert.equal(
    zillowAgentDirectoryUrl({ state: 'AL', kind: 'place', name: 'Abbeville city' }),
    'https://www.zillow.com/professionals/real-estate-agent-reviews/abbeville-al/',
  )
  assert.equal(
    zillowAgentDirectoryUrl({ state: 'FL', kind: 'place', name: 'St. Augustine city' }),
    'https://www.zillow.com/professionals/real-estate-agent-reviews/st-augustine-fl/',
  )
  assert.equal(
    zillowAgentDirectoryUrl({ state: 'AL', kind: 'zip', name: '35116' }),
    'https://www.zillow.com/professionals/real-estate-agent-reviews/35116/',
  )
})

test('Zillow agent cards are read from their visible text', async () => {
  const { parseZillowAgentCard } = await import('../src/zillow')
  assert.deepEqual(
    parseZillowAgentCard(
      'Andy Johns\n5.0\nstars\n (33)\nLan Darty Real Estate and Development\n\n$12K - $605K price range\n\n25 sales last 12 months\n\n54 sales in Abbeville',
      'https://www.zillow.com/profile/ajohns61',
    ),
    {
      profileUrl: 'https://www.zillow.com/profile/ajohns61',
      name: 'Andy Johns',
      brokerage: 'Lan Darty Real Estate and Development',
      team: false,
      rating: 5,
      reviews: 33,
      priceRange: '$12K - $605K',
      salesLast12Months: 25,
      salesInLocation: 54,
    },
  )
  const team = parseZillowAgentCard(
    'Status:\nTEAM\n5.0\nstars\n (4)\nLaura Turner\nBackwater Realty Inc\n\n$11K - $664K team price range\n\n13 team sales last 12 months\n\n30 team sales in Abbeville',
    'https://www.zillow.com/profile/claura1st',
  )
  assert.equal(team?.team, true)
  assert.equal(team?.name, 'Laura Turner')
  assert.equal(team?.brokerage, 'Backwater Realty Inc')
  assert.equal(team?.priceRange, '$11K - $664K')
  assert.equal(team?.salesLast12Months, 13)
  assert.equal(team?.salesInLocation, 30)
  const quiet = parseZillowAgentCard(
    'Casey Bearden\nNo reviews\nLudlam - Silva Realty LLC\n\nNo recent price range\n\nNo sales last 12 months\n\n2 sales in Abbeville',
    'https://www.zillow.com/profile/caseybearden5',
  )
  assert.equal(quiet?.rating, null)
  assert.equal(quiet?.priceRange, '')
  assert.equal(quiet?.salesLast12Months, 0)
  assert.equal(parseZillowAgentCard('Connect with a local agent', 'https://www.zillow.com/agent-finder/'), null)
})

test('Zillow results pages are classified', async () => {
  const { classifyZillowResultsPage } = await import('../src/zillow')
  assert.equal(classifyZillowResultsPage("Sorry, we couldn't find anyone", 0), 'none')
  assert.equal(classifyZillowResultsPage('Press & Hold to confirm you are a human', 0), 'check')
  assert.equal(classifyZillowResultsPage('324 agents found', 15), 'agents')
  assert.equal(classifyZillowResultsPage('', 0), 'unknown')
})

test('Zillow extension jobs are read leniently and validated', async () => {
  const { readZillowJobs, zillowExtResultSchema, zillowReadFile, zillowReadStatsSchema, ZILLOW_EXT_FORMAT_VERSION } = await import('../src/zillow')
  const job = {
    version: ZILLOW_EXT_FORMAT_VERSION,
    id: '0b6f8a5e-3c1a-4a59-9a77-1f6b1c2d3e4f',
    runId: '1c7f9b6f-4d2b-4b6a-8b88-2a7c2d3e4f50',
    createdAt: '2026-11-26T12:00:00.000Z',
    title: 'Alabama · 1 location',
    locations: [
      { index: 0, key: 'AL|place|Abbeville city', label: 'Abbeville, AL', url: 'https://www.zillow.com/professionals/real-estate-agent-reviews/abbeville-al/' },
    ],
    pacing: { pagePauseSec: 20, locationPauseSec: 30 },
  }
  assert.equal(readZillowJobs({ jobs: [job, { broken: true }] }).length, 1)
  assert.equal(readZillowJobs(null).length, 0)
  // Only Zillow agent directory addresses are accepted.
  assert.equal(readZillowJobs({ jobs: [{ ...job, locations: [{ ...job.locations[0], url: 'https://example.com/' }] }] }).length, 0)
  const result = zillowExtResultSchema.safeParse({
    version: ZILLOW_EXT_FORMAT_VERSION,
    jobId: job.id,
    index: 0,
    key: 'AL|place|Abbeville city',
    outcome: 'agents',
    found: '324 agents found',
    pages: 1,
    complete: false,
    updatedAt: '2026-11-26T12:01:00.000Z',
    cards: [
      { profileUrl: 'https://www.zillow.com/profile/ajohns61', name: 'Andy Johns', brokerage: 'Lan Darty', team: false, rating: 5, reviews: 33, priceRange: '$12K - $605K', salesLast12Months: 25, salesInLocation: 54 },
    ],
  })
  assert.equal(result.success, true)
  const read = zillowReadStatsSchema.safeParse({ version: ZILLOW_EXT_FORMAT_VERSION, profiles: 38, withoutEmail: 0 })
  assert.equal(read.success, true)
  assert.deepEqual(read.data, { version: ZILLOW_EXT_FORMAT_VERSION, profiles: 38, withoutEmail: 0 })
  const detailedRead = zillowReadStatsSchema.parse({
    version: ZILLOW_EXT_FORMAT_VERSION,
    listings: 15,
    agents: 12,
    duplicates: 3,
    profiles: 2,
    withEmail: 1,
    withoutEmail: 1,
    queued: 10,
  })
  assert.equal(detailedRead.duplicates, 3)
  assert.equal(detailedRead.withEmail, 1)
  assert.equal(zillowReadFile(job.id), `results/${job.id}/read.json`)
  assert.equal(zillowReadStatsSchema.safeParse({ version: 1, profiles: -1, withoutEmail: 0 }).success, false)
})

test('Zillow agent profiles are read from their summary block', async () => {
  const { parseZillowProfile } = await import('../src/zillow')
  // A team profile (text as Zillow shows it, shortened): the sales carousel above, then the summary block.
  const team = parseZillowProfile(
    'https://www.zillow.com/profile/JeremyMillerRealtor',
    {
      text: [
        'Jeremy Miller', '(Prefer not to say)', 'Local Realty', 'Lead of Miller & Company', '5.0', 'stars', '498 team reviews', 'TEAM',
        'Recent Sales', '54', 'Sales last 12 months', '1,489', 'Total sales',
        'Contact Miller & Company', 'Name', 'Phone', 'Email', 'Message',
        'TEAM', 'Jeremy Miller', '(Prefer not to say)', 'Local Realty', 'Lead of Miller & Company', '5.0', 'stars', '498 team reviews',
        '53', 'sales last 12 months', '1,489', 'total sales', '$18K-$1.3M', 'price range', '$348K', 'average price',
        '20', 'years of experience', 'See license information', '(205) 451-3044', '(205) 451-3044',
        'millercompanyrealestate@gmail.com', '4000 Eagle Point Corporate Dr', 'Birmingham, AL, 35242', 'Nearby cities',
      ].join('\n'),
      links: [
        { href: 'http://www.localrealtyflatfee.com/', text: 'FULL SERVICE FLAT LISTING FEE' },
        { href: 'tel:(205) 451-3044', text: '(205) 451-3044' },
        { href: 'tel:(205) 451-3044', text: '(205) 451-3044' },
        { href: 'mailto:millercompanyrealestate@gmail.com', text: 'millercompanyrealestate@gmail.com' },
        { href: 'https://maps.google.com/?q=4000+Eagle+Point+Corporate+Dr%2C+Birmingham%2C+AL%2C+35242', text: '4000 Eagle Point Corporate Dr\nBirmingham, AL, 35242' },
      ],
    },
    { name: 'Jeremy Miller', brokerage: 'Local Realty' },
    '2026-11-27T10:00:00.000Z',
  )
  assert.deepEqual(team, {
    profileUrl: 'https://www.zillow.com/profile/JeremyMillerRealtor',
    role: 'Lead of Miller & Company',
    phone: '(205) 451-3044',
    officePhone: '(205) 451-3044',
    email: 'millercompanyrealestate@gmail.com',
    address: '4000 Eagle Point Corporate Dr, Birmingham, AL, 35242',
    salesLast12Months: 53,
    totalSales: 1489,
    priceRange: '$18K-$1.3M',
    averagePrice: '$348K',
    experienceYears: 20,
    readAt: '2026-11-27T10:00:00.000Z',
  })
  // A single agent with one phone and no years of experience: those stay empty (shown as "-").
  const agent = parseZillowProfile(
    'https://www.zillow.com/profile/ajohns61',
    {
      text: [
        'Andy Johns', 'Lan Darty Real Estate and Development', '5.0', 'stars', '33 reviews',
        '25', 'sales last 12 months', '257', 'total sales', '$12K-$605K', 'price range', '$131K', 'average price',
        'See license information', '(334) 685-2438', 'ajohns61@yahoo.com', '3124 W. Main St. Suite 6', 'Dothan, AL, 36305', 'Nearby cities',
      ].join('\n'),
      links: [
        { href: 'tel:(334) 685-2438', text: '(334) 685-2438' },
        { href: 'mailto:ajohns61@yahoo.com', text: 'ajohns61@yahoo.com' },
        { href: 'https://maps.google.com/?q=3124+W.+Main+St.+Suite+6%2C+Dothan%2C+AL%2C+36305', text: '3124 W. Main St. Suite 6\nDothan, AL, 36305' },
      ],
    },
    { name: 'Andy Johns', brokerage: 'Lan Darty Real Estate and Development' },
  )
  assert.equal(agent.role, '')
  assert.equal(agent.phone, '(334) 685-2438')
  assert.equal(agent.officePhone, '')
  assert.equal(agent.address, '3124 W. Main St. Suite 6, Dothan, AL, 36305')
  assert.equal(agent.totalSales, 257)
  assert.equal(agent.experienceYears, null)
  // A page that is not a profile yields an empty profile.
  const empty = parseZillowProfile('https://www.zillow.com/profile/x', { text: 'Something else', links: [] }, { name: 'X', brokerage: '' })
  assert.equal(empty.salesLast12Months, null)
  assert.equal(empty.phone, '')
})

test('a Zillow location past 375 agents continues in narrower directory searches', async () => {
  const {
    ZILLOW_LANGUAGES,
    ZILLOW_PRICE_BANDS,
    ZILLOW_SEARCH_CAP,
    zillowDirectoryPageUrl,
    zillowDirectorySliceKey,
    zillowFollowUpUrls,
    zillowListedAgents,
    zillowNameTokens,
    zillowSearchHitCap,
  } = await import('../src/zillow')
  const base = 'https://www.zillow.com/professionals/real-estate-agent-reviews/montgomery-al/'
  assert.equal(ZILLOW_SEARCH_CAP, 375)
  assert.equal(zillowListedAgents('1,942 agents found'), 1942)
  assert.equal(zillowListedAgents('1 agent found'), 1)
  assert.equal(zillowListedAgents('Sorry, we could not find anyone'), null)
  // 25 pages is Zillow's last page. A shorter list, or a full 375, is not a reason to search again.
  assert.equal(zillowSearchHitCap(25, 1942), true)
  assert.equal(zillowSearchHitCap(25, null), true)
  assert.equal(zillowSearchHitCap(25, 375), false)
  assert.equal(zillowSearchHitCap(22, 326), false)
  assert.deepEqual(zillowNameTokens('Chondra A. Perdue'), ['chondra', 'perdue'])
  assert.deepEqual(zillowNameTokens('Berkshire Hathaway HomeServices Showcase Properties'), ['berkshire', 'hathaway', 'showcase'])
  assert.equal(zillowDirectoryPageUrl(base, 1), base)
  assert.equal(zillowDirectoryPageUrl(base, 2), `${base}?page=2`)
  const smithPage = new URL(zillowDirectoryPageUrl(`${base}?name=smith`, 3))
  assert.equal(smithPage.searchParams.get('name'), 'smith')
  assert.equal(smithPage.searchParams.get('page'), '3')

  const already = new Set([zillowDirectorySliceKey(base)])
  const follow = zillowFollowUpUrls(base, base, true, ['Towannah Smith', 'The Realty Team'], already)
  const names = follow.filter((url) => new URL(url).searchParams.get('name') && !new URL(url).searchParams.get('specialties') && !new URL(url).searchParams.get('priceRange'))
  assert.deepEqual(names.map((url) => new URL(url).searchParams.get('name')).sort(), ['smith', 'towannah'])
  assert.equal(follow.filter((url) => new URL(url).searchParams.get('specialties') === 'luxury-homes' && !new URL(url).searchParams.get('name')).length, 1)
  assert.equal(follow.filter((url) => new URL(url).searchParams.has('languages')).length, ZILLOW_LANGUAGES.length)
  assert.equal(follow.filter((url) => new URL(url).searchParams.has('priceRange') && !new URL(url).searchParams.get('name')).length, ZILLOW_PRICE_BANDS.length)
  for (const url of follow) assert.equal(zillowDirectorySliceKey(url), url)
  // The same name is not queued twice, and a list that fits in 25 pages does not add price or specialty searches.
  const again = zillowFollowUpUrls(base, base, false, ['Towannah Smith'], new Set([...already, ...names]))
  assert.equal(again.length, 0)

  const smith = names.find((url) => new URL(url).searchParams.get('name') === 'smith')!
  const split = zillowFollowUpUrls(base, smith, true, ['Garrett Smith'], new Set([...already, ...follow]))
  assert.ok(split.some((url) => new URL(url).searchParams.get('name') === 'garrett' && !new URL(url).searchParams.get('priceRange')))
  assert.ok(split.some((url) => new URL(url).searchParams.get('name') === 'smith' && new URL(url).searchParams.get('specialties') === 'luxury-homes'))
  assert.ok(split.some((url) => new URL(url).searchParams.get('name') === 'smith' && new URL(url).searchParams.get('priceRange') === '1000000,500000000'))
  assert.equal(split.filter((url) => new URL(url).searchParams.get('name') === 'smith' && !new URL(url).searchParams.get('specialties') && !new URL(url).searchParams.get('priceRange')).length, 0)
})

test('Removed Zillow profile options are read as their nearest current option', async () => {
  const { upgradeZillowProfileMode } = await import('../src/zillow')
  const { desktopPreferencesSchema, defaultDesktopPreferences } = await import('../src/index')
  const { applyPreferencesFile } = await import('../src/preferences-file')
  assert.equal(upgradeZillowProfileMode('python'), 'python')
  assert.equal(upgradeZillowProfileMode('after-each-page'), 'after-each-page')
  assert.equal(upgradeZillowProfileMode('after-location'), 'after-each-page')
  assert.equal(upgradeZillowProfileMode('desktop'), 'python')
  assert.equal(upgradeZillowProfileMode('off'), 'python')
  // A saved preferences file with a removed value still loads (it is not reset to the defaults).
  assert.equal(defaultDesktopPreferences.zillowProfileWorkers, 1)
  const saved = desktopPreferencesSchema.parse({ ...defaultDesktopPreferences, zillowProfileMode: 'off', zillowProfileWorkers: 6 })
  assert.equal(saved.zillowProfileMode, 'python')
  assert.equal(saved.zillowProfileWorkers, 4)
  const kept = desktopPreferencesSchema.parse({ ...defaultDesktopPreferences, zillowProfileWorkers: 2 })
  assert.equal(kept.zillowProfileWorkers, 2)
  // An exported settings file with a removed value imports as the nearest option.
  const imported = applyPreferencesFile(
    {
      app: 'LeadsGhr',
      kind: 'preferences',
      version: 1,
      exportedAt: '2026-11-29T00:00:00.000Z',
      preferences: { zillowProfileMode: 'after-location', zillowProfileWorkers: 8 },
    },
    defaultDesktopPreferences,
  )
  assert.equal(imported.preferences.zillowProfileMode, 'after-each-page')
  assert.equal(imported.preferences.zillowProfileWorkers, 4)
})

test('A Zillow job started in one Chrome profile is not listed in another', async () => {
  const { zillowJobsForInstall } = await import('../src/zillow')
  const a = '11111111-1111-4111-8111-111111111111'
  const b = '22222222-2222-4222-8222-222222222222'
  const jobs = [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }, { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }, { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }]
  const owners = { version: 1, owners: { [jobs[0].id]: { install: a, at: '2026-12-25T00:00:00Z' }, [jobs[1].id]: { install: b, at: '2026-12-25T00:00:00Z' } } }
  assert.deepEqual(zillowJobsForInstall(jobs, owners, a).map((job) => job.id), [jobs[0].id, jobs[2].id])
  assert.deepEqual(zillowJobsForInstall(jobs, owners, b).map((job) => job.id), [jobs[1].id, jobs[2].id])
  // No owners file yet: every job is listed.
  assert.equal(zillowJobsForInstall(jobs, null, a).length, 3)
})

test('LeadsGhr Zillow counts a job from its own results files', async () => {
  const { zillowJobStatsFromResults } = await import('../src/zillow')
  const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const card = (id: string) => ({ profileUrl: `https://www.zillow.com/profile/${id}`, name: id, brokerage: '', team: false, rating: null, reviews: 0, priceRange: '', salesLast12Months: 0, salesInLocation: 0 })
  const profile = (id: string, email: string) => ({ profileUrl: `https://www.zillow.com/profile/${id}`, role: '', phone: '', officePhone: '', email, address: '', salesLast12Months: null, totalSales: null, priceRange: '', averagePrice: '', experienceYears: null, readAt: '2026-12-31T00:00:00Z' })
  const file = (index: number, complete: boolean, outcome: string, cards: string[], profiles: [string, string][]) => ({
    version: 1, jobId, index, key: `FL|place|Town ${index}`, outcome, found: '', pages: 1, complete, updatedAt: '2026-12-31T00:00:00Z',
    cards: cards.map(card), profiles: profiles.map(([id, email]) => profile(id, email)),
  })
  const stats = zillowJobStatsFromResults([
    file(0, true, 'agents', ['a', 'b', 'c'], [['a', 'a@x.com'], ['b', '']]),
    file(1, false, 'agents', ['c', 'd'], [['d', 'd@x.com']]),
    file(2, true, 'none', [], []),
    { broken: true },
  ])
  assert.equal(stats.listings, 5)
  assert.equal(stats.agents, 4)
  assert.equal(stats.duplicates, 1)
  assert.equal(stats.profiles, 3)
  assert.equal(stats.withEmail, 2)
  assert.equal(stats.withoutEmail, 1)
  assert.equal(stats.queued, 1)
  assert.deepEqual(stats.perLocation, { 0: 3, 1: 2, 2: 0 })
  assert.equal(stats.withAgents, 1)
  assert.equal(stats.noAgents, 1)
  assert.deepEqual(stats.completed, [0, 2])
})

test('LeadsGhr Zillow names a job by full state names and location count', async () => {
  const { zillowJobTitle } = await import('../src/zillow')
  const at = (key: string) => ({ index: 0, key, label: '', url: 'https://www.zillow.com/professionals/real-estate-agent-reviews/x/' })
  assert.equal(zillowJobTitle({ locations: [at('FL|place|a'), at('FL|place|b')] }), 'Florida · 2 locations')
  assert.equal(
    zillowJobTitle({ locations: [at('AZ|place|a'), at('CT|place|b'), at('AR|zip|c')] }),
    'Arizona, Connecticut +1 · 3 locations',
  )
})
