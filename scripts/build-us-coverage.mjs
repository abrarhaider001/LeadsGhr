// Builds packages/app/data/us-coverage.json, the geographic coverage inventory used by Zillow Scraper, from the US
// Census Bureau's official 2024 Gazetteer files and the 2020 ZCTA-to-county relationship file (public domain).
//
//   node scripts/build-us-coverage.mjs <folder with the Census files>
//
// The folder must hold (unzipped): 2024_Gaz_counties_national.txt, 2024_Gaz_place_national.txt,
// 2024_Gaz_cousubs_national.txt, and tab20_zcta520_county20_natl.txt, from
// https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/ and
// https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/.
//
// Coverage: the 50 states and the District of Columbia (Puerto Rico and the island areas are left out). For each:
//   counties      every county and county-equivalent (parishes, boroughs, census areas, independent cities)
//   places        every incorporated place (cities, towns, villages, boroughs, municipalities) and every CDP
//   subdivisions  every active county subdivision government (FUNCSTAT A: New England towns, townships,
//                 plantations ...) whose name is not already a place in that state
//   zips          every ZIP Code Tabulation Area (ZCTA) touching the state; PO-box-only and single-business ZIP
//                 codes have no ZCTA and are therefore not in the inventory (a documented gap)
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const folder = process.argv[2]
if (!folder) throw new Error('Pass the folder that holds the Census files.')
const read = (name) => readFileSync(join(folder, name), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean)
const table = (name, separator = '\t') => {
  const [head, ...rows] = read(name)
  const columns = head.split(separator).map((column) => column.trim())
  return rows.map((row) => Object.fromEntries(row.split(separator).map((value, index) => [columns[index], value.trim()])))
}

const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}

const states = new Map()
const fipsToAbbr = new Map()
const state = (abbr) => {
  if (!states.has(abbr))
    states.set(abbr, { abbr, name: STATE_NAMES[abbr], counties: [], places: [], subdivisions: [], zips: new Set() })
  return states.get(abbr)
}

for (const row of table('2024_Gaz_counties_national.txt')) {
  if (!STATE_NAMES[row.USPS]) continue
  fipsToAbbr.set(row.GEOID.slice(0, 2), row.USPS)
  state(row.USPS).counties.push(row.NAME)
}
for (const row of table('2024_Gaz_place_national.txt')) {
  if (STATE_NAMES[row.USPS]) state(row.USPS).places.push(row.NAME)
}
for (const row of table('2024_Gaz_cousubs_national.txt')) {
  if (!STATE_NAMES[row.USPS] || row.FUNCSTAT !== 'A') continue
  const entry = state(row.USPS)
  // A town that is also a Census place is listed once, as a place.
  if (!entry.placeNames) entry.placeNames = new Set(entry.places.map((name) => name.toLowerCase()))
  if (!entry.placeNames.has(row.NAME.toLowerCase())) entry.subdivisions.push(row.NAME)
}
for (const row of table('tab20_zcta520_county20_natl.txt', '|')) {
  const zip = row.GEOID_ZCTA5_20
  const abbr = fipsToAbbr.get((row.GEOID_COUNTY_20 || '').slice(0, 2))
  if (zip && abbr) state(abbr).zips.add(zip)
}

const byName = (a, b) => a.localeCompare(b)
const output = {
  version: 1,
  source:
    'US Census Bureau 2024 Gazetteer files (counties, places, county subdivisions) and the 2020 ZCTA-to-county relationship file',
  builtAt: new Date().toISOString().slice(0, 10),
  states: [...states.values()]
    .sort((a, b) => byName(a.name, b.name))
    .map(({ abbr, name, counties, places, subdivisions, zips }) => ({
      abbr,
      name,
      counties: counties.sort(byName),
      places: places.sort(byName),
      subdivisions: subdivisions.sort(byName),
      zips: [...zips].sort(),
    })),
}
const totals = output.states.reduce(
  (sum, item) => ({
    states: sum.states + 1,
    counties: sum.counties + item.counties.length,
    places: sum.places + item.places.length,
    subdivisions: sum.subdivisions + item.subdivisions.length,
    zips: sum.zips + item.zips.length,
  }),
  { states: 0, counties: 0, places: 0, subdivisions: 0, zips: 0 },
)
output.totals = totals
writeFileSync(new URL('../packages/app/data/us-coverage.json', import.meta.url), JSON.stringify(output))
console.log(totals)
