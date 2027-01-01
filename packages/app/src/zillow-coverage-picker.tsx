import { useMemo, useState } from 'react'
import {
  ZILLOW_KIND_LABELS,
  ZILLOW_LOCATION_KINDS,
  zillowLocationKey,
  type ZillowLocationKind,
} from '@leadsghr/schemas'
import { Icon } from '@leadsghr/ui'
import { CustomSelect } from './custom-select'
import { ChoiceCard, ChoiceTile, IconAction, choiceGrid, pageChoices } from './search-setup-page'

type InventoryState = {
  abbr: string
  name: string
  counties: string[]
  places: string[]
  subdivisions: string[]
  zips: string[]
}
export type CoverageInventory = {
  source: string
  builtAt: string
  states: InventoryState[]
  totals: { states: number; counties: number; places: number; subdivisions: number; zips: number }
}

const FIELD: Record<
  ZillowLocationKind,
  keyof Pick<InventoryState, 'counties' | 'places' | 'subdivisions' | 'zips'>
> = {
  county: 'counties',
  place: 'places',
  subdivision: 'subdivisions',
  zip: 'zips',
}
/** Kinds offered in the picker. Counties are left out: Zillow's agent directory has no county results (every county
 * page says "Sorry, we couldn't find anyone"), so they would only add empty checks. */
const PICKABLE_KINDS = ZILLOW_LOCATION_KINDS.filter((kind) => kind !== 'county')

type Location = { key: string; label: string; state: string; kind: ZillowLocationKind }
type Method = 'search' | 'pages' | 'numbers'

/** Every location of the given states (optionally one kind), in inventory order, labelled like New Search. */
function locationsOf(states: InventoryState[], kind: ZillowLocationKind | 'all'): Location[] {
  const kinds = kind === 'all' ? PICKABLE_KINDS : [kind]
  const out: Location[] = []
  for (const state of states)
    for (const item of kinds)
      for (const name of state[FIELD[item]])
        out.push({
          key: zillowLocationKey(state.abbr, item, name),
          label: `${item === 'zip' ? `ZIP ${name}` : name}, ${state.name}`,
          state: state.abbr,
          kind: item,
        })
  return out
}

const validRange = (from: string, to: string, maximum: number) => {
  const first = Number(from)
  const last = Number(to)
  return (
    Number.isInteger(first) &&
    Number.isInteger(last) &&
    first >= 1 &&
    last >= first &&
    last <= maximum
  )
}

const locationCount = (state: InventoryState) =>
  state.places.length + state.subdivisions.length + state.zips.length

/**
 * Add Job, step 1 (like New Search's U.S. States): choose the states. There is no niche section, because Zillow's
 * agent directory lists only real estate agents. Select locations opens step 2.
 */
export function ZillowStatesStep({
  inventory,
  states,
  onStates,
  selected,
  onSelected,
  onNext,
}: {
  inventory: CoverageInventory
  states: string[]
  onStates(next: string[]): void
  selected: Set<string>
  onSelected(next: Set<string>): void
  onNext(): void
}) {
  const [query, setQuery] = useState('')
  const visible = inventory.states.filter((state) =>
    state.name.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const toggle = (abbr: string) => {
    const removing = states.includes(abbr)
    onStates(removing ? states.filter((item) => item !== abbr) : [...states, abbr])
    // Locations of a state that is no longer chosen are dropped from the selection.
    if (removing) onSelected(new Set([...selected].filter((key) => !key.startsWith(`${abbr}|`))))
  }
  return (
    <>
      <ChoiceCard
        title="U.S. States"
        description="Select one or more states to reveal every city, town, and ZIP code in them."
        query={query}
        onQuery={setQuery}
        queryLabel="Find a state"
        placeholder="Search states..."
        filters={
          <>
            <IconAction
              label="Clear states"
              disabled={!states.length}
              onClick={() => {
                onStates([])
                onSelected(new Set())
              }}
            >
              <Icon name="clear" size={16} />
            </IconAction>
            <IconAction
              label="Select all states"
              disabled={states.length === inventory.states.length}
              onClick={() => onStates(inventory.states.map((state) => state.abbr))}
            >
              <Icon name="selectAll" size={16} />
            </IconAction>
          </>
        }
        empty={visible.length ? undefined : 'No states match this search.'}
      >
        {visible.map((state) => (
          <ChoiceTile
            key={state.abbr}
            fill
            label={`${state.name} · ${locationCount(state).toLocaleString()}`}
            selected={states.includes(state.abbr)}
            onClick={() => toggle(state.abbr)}
          />
        ))}
      </ChoiceCard>
      <div className="la-search-start border-t border-border">
        <p className="la-choice-footnote">Choose one or more states before selecting locations.</p>
        <button type="button" disabled={!states.length} onClick={onNext}>
          Select locations
        </button>
      </div>
    </>
  )
}

/**
 * Add Job, step 2 (like New Search's Location page): the locations of the chosen states in pages, with the location
 * type, Selection method (Search, By page, By number), Clear locations, and Select all. Add Job sends the job.
 */
export function ZillowLocationsStep({
  inventory,
  states,
  selected,
  onSelected,
  onStart,
}: {
  inventory: CoverageInventory
  states: string[]
  selected: Set<string>
  onSelected(next: Set<string>): void
  onStart(): void
}) {
  const [kind, setKind] = useState<ZillowLocationKind | 'all'>('all')
  const [query, setQuery] = useState('')
  const [method, setMethod] = useState<Method>('search')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(50)
  const [pageFrom, setPageFrom] = useState('1')
  const [pageTo, setPageTo] = useState('1')
  const [numberFrom, setNumberFrom] = useState('1')
  const [numberTo, setNumberTo] = useState('100')
  const [rangeMessage, setRangeMessage] = useState('')

  const chosen = useMemo(
    () => inventory.states.filter((state) => states.includes(state.abbr)),
    [inventory, states],
  )
  const all = useMemo(() => locationsOf(chosen, kind), [chosen, kind])
  const matches = useMemo(() => {
    const words = query.trim().toLowerCase()
    return words ? all.filter((item) => item.label.toLowerCase().includes(words)) : all
  }, [all, query])
  const pageCount = Math.ceil(matches.length / perPage)
  const current = Math.min(page, Math.max(1, pageCount))
  const first = (current - 1) * perPage
  const visible = matches.slice(first, current * perPage)
  const allMatchesSelected = matches.length > 0 && matches.every((item) => selected.has(item.key))

  const toggle = (key: string) => {
    const next = new Set(selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    onSelected(next)
  }
  function selectRange(by: 'pages' | 'numbers') {
    const pages = by === 'pages'
    const from = pages ? pageFrom : numberFrom
    const to = pages ? pageTo : numberTo
    const maximum = pages ? pageCount : matches.length
    if (!validRange(from, to, maximum)) {
      setRangeMessage(
        `Enter a valid ${pages ? 'page' : 'location number'} range from 1 to ${maximum}.`,
      )
      return
    }
    const start = pages ? (Number(from) - 1) * perPage : Number(from) - 1
    const end = pages ? Number(to) * perPage : Number(to)
    const picked = matches.slice(start, end)
    onSelected(new Set([...selected, ...picked.map((item) => item.key)]))
    setRangeMessage(
      `${picked.length.toLocaleString()} locations selected from ${pages ? 'pages' : 'numbers'} ${from} to ${to}.`,
    )
  }
  const clearButton = (
    <button
      type="button"
      className="la-location-clear la-choice-icon-action"
      aria-label="Clear locations"
      title="Clear locations"
      onClick={() => onSelected(new Set())}
      disabled={!selected.size}
    >
      <Icon name="clear" size={18} />
    </button>
  )

  return (
    <>
      <section className="la-choice-section la-location-section">
        <div className="la-choice-heading la-location-heading">
          <div className="la-location-selection-controls">
            <div className="la-location-method">
              <span>Location type</span>
              <CustomSelect
                label="Location type"
                value={kind}
                onChange={(value) => {
                  setKind(value as ZillowLocationKind | 'all')
                  setPage(1)
                }}
                options={[
                  { value: 'all', label: 'All location types' },
                  ...PICKABLE_KINDS.map((item) => ({
                    value: item,
                    label: ZILLOW_KIND_LABELS[item],
                  })),
                ]}
              />
            </div>
            <div className="la-location-method">
              <span>Selection method</span>
              <CustomSelect
                label="Location selection method"
                value={method}
                onChange={(value) => {
                  setMethod(value as Method)
                  setRangeMessage('')
                  if (value !== 'search') {
                    setQuery('')
                    setPage(1)
                  }
                }}
                options={[
                  { value: 'search', label: 'Search' },
                  { value: 'pages', label: 'By page' },
                  { value: 'numbers', label: 'By number' },
                ]}
              />
            </div>
            {method === 'search' && (
              <div className="la-choice-toolbar la-location-search-controls">
                <input
                  type="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    setPage(1)
                  }}
                  placeholder="Find a city, place, or ZIP code..."
                  aria-label="Find a location"
                />
                <button
                  type="button"
                  className="la-choice-icon-action"
                  aria-label="Clear locations"
                  title="Clear locations"
                  onClick={() => onSelected(new Set())}
                  disabled={!selected.size}
                >
                  <Icon name="clear" size={18} />
                </button>
                <button
                  type="button"
                  className="la-choice-icon-action la-choice-icon-action--add"
                  aria-label={
                    query.trim() ? 'Select all matching locations' : 'Select all locations'
                  }
                  title={query.trim() ? 'Select all matching locations' : 'Select all locations'}
                  onClick={() =>
                    onSelected(new Set([...selected, ...matches.map((item) => item.key)]))
                  }
                  disabled={!matches.length || allMatchesSelected}
                >
                  <Icon name="selectAll" size={18} />
                </button>
              </div>
            )}
            {method !== 'search' && matches.length > 0 && (
              <div className="la-location-ranges">
                <div className="la-location-range">
                  <strong>
                    {method === 'pages' ? 'Select page range' : 'Select location numbers'}
                  </strong>
                  <label>
                    {method === 'pages' ? 'From page' : 'From'}{' '}
                    <input
                      type="number"
                      min={1}
                      max={method === 'pages' ? pageCount : matches.length}
                      value={method === 'pages' ? pageFrom : numberFrom}
                      onChange={(event) =>
                        (method === 'pages' ? setPageFrom : setNumberFrom)(event.target.value)
                      }
                    />
                  </label>
                  <label>
                    {method === 'pages' ? 'To page' : 'To'}{' '}
                    <input
                      type="number"
                      min={1}
                      max={method === 'pages' ? pageCount : matches.length}
                      value={method === 'pages' ? pageTo : numberTo}
                      onChange={(event) =>
                        (method === 'pages' ? setPageTo : setNumberTo)(event.target.value)
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="la-location-range-icon"
                    aria-label={
                      method === 'pages'
                        ? 'Select pages in range'
                        : 'Select locations in number range'
                    }
                    title={
                      method === 'pages'
                        ? 'Select pages in range'
                        : 'Select locations in number range'
                    }
                    disabled={
                      method === 'pages'
                        ? !validRange(pageFrom, pageTo, pageCount)
                        : !validRange(numberFrom, numberTo, matches.length)
                    }
                    onClick={() => selectRange(method)}
                  >
                    <Icon name="selectAll" size={18} />
                  </button>
                </div>
              </div>
            )}
            {method !== 'search' && clearButton}
          </div>
        </div>
        {rangeMessage ? <p className="la-mailer-status">{rangeMessage}</p> : null}
        {visible.length === 0 ? (
          <p className="m-0 text-(length:--ui-text-sm) text-muted-foreground">
            No locations match this search.
          </p>
        ) : (
          <div className={choiceGrid}>
            {visible.map((item, index) => (
              <ChoiceTile
                key={item.key}
                fill
                prefix={method === 'numbers' ? (first + index + 1).toLocaleString() : undefined}
                label={item.label}
                selected={selected.has(item.key)}
                onClick={() => toggle(item.key)}
              />
            ))}
          </div>
        )}
      </section>
      <div className="la-search-start">
        <div className="la-location-footer-pagination">
          {pageCount > 1 && (
            <nav className="la-choice-pagination" aria-label="Location pages">
              <div className="la-choice-page-buttons">
                <button
                  type="button"
                  className="la-location-page-arrow la-location-page-arrow--previous"
                  aria-label="Previous location page"
                  title="Previous page"
                  disabled={current === 1}
                  onClick={() => setPage(current - 1)}
                >
                  <Icon name="chevron" size={15} />
                </button>
                {pageChoices(current, pageCount).map((item, index) =>
                  item === 'ellipsis' ? (
                    <span key={`gap-${index}`} aria-hidden="true">
                      ...
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      aria-current={item === current ? 'page' : undefined}
                      onClick={() => setPage(item)}
                    >
                      {item}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  className="la-location-page-arrow"
                  aria-label="Next location page"
                  title="Next page"
                  disabled={current === pageCount}
                  onClick={() => setPage(current + 1)}
                >
                  <Icon name="chevron" size={15} />
                </button>
              </div>
              <div className="la-choice-page-size">
                <span>Results per page</span>
                <CustomSelect
                  label="Results per page"
                  value={String(perPage)}
                  onChange={(value) => {
                    setPerPage(Number(value))
                    setPage(1)
                  }}
                  options={[
                    { value: '25', label: '25' },
                    { value: '50', label: '50' },
                    { value: '100', label: '100' },
                  ]}
                />
              </div>
              <span className="la-choice-page-range">
                {first + 1}-{Math.min(current * perPage, matches.length)} of{' '}
                {matches.length.toLocaleString()}
              </span>
            </nav>
          )}
        </div>
        <button type="button" disabled={!selected.size} onClick={onStart}>
          Add Job{selected.size ? ` (${selected.size.toLocaleString()})` : ''}
        </button>
      </div>
    </>
  )
}
