import { useEffect, useMemo, useState } from 'react'
import {
  ZILLOW_KIND_LABELS,
  ZILLOW_LOCATION_KINDS,
  zillowLocationKey,
  type ZillowLocationKind,
} from '@leadsghr/schemas'
import { Icon } from '@leadsghr/ui'
import { CustomSelect } from './custom-select'
import { ChoiceCard, ChoiceTile, IconAction } from './search-setup-page'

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

const FIELD: Record<ZillowLocationKind, keyof Pick<InventoryState, 'counties' | 'places' | 'subdivisions' | 'zips'>> = {
  county: 'counties',
  place: 'places',
  subdivision: 'subdivisions',
  zip: 'zips',
}
const PAGE = 240
/** Kinds offered in the picker. Counties are left out: Zillow's agent directory has no county results (every county
 * page says "Sorry, we couldn't find anyone"), so they would only add empty checks. */
const PICKABLE_KINDS = ZILLOW_LOCATION_KINDS.filter((kind) => kind !== 'county')

type Location = { key: string; label: string; state: string; kind: ZillowLocationKind }

/** Every location of the given states (optionally one kind), in inventory order. */
function locationsOf(states: InventoryState[], kind: ZillowLocationKind | 'all'): Location[] {
  const kinds = kind === 'all' ? PICKABLE_KINDS : [kind]
  const out: Location[] = []
  for (const state of states)
    for (const item of kinds)
      for (const name of state[FIELD[item]])
        out.push({
          key: zillowLocationKey(state.abbr, item, name),
          label: item === 'zip' ? `ZIP ${name}` : name,
          state: state.abbr,
          kind: item,
        })
  return out
}

/**
 * Zillow Scraper location picker, like New Search: choose states, then locations of every kind from the coverage
 * inventory (places and CDPs, towns and townships, ZIP codes; not counties). The parent starts the coverage run with the
 * selected keys.
 */
export function ZillowCoveragePicker({
  inventory,
  selected,
  onSelected,
}: {
  inventory: CoverageInventory
  selected: Set<string>
  onSelected(next: Set<string>): void
}) {
  const [states, setStates] = useState<string[]>([])
  const [stateQuery, setStateQuery] = useState('')
  const [kind, setKind] = useState<ZillowLocationKind | 'all'>('all')
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)

  const chosenStates = useMemo(
    () => inventory.states.filter((state) => states.includes(state.abbr)),
    [inventory, states],
  )
  const matches = useMemo(() => {
    const words = query.trim().toLowerCase()
    const all = locationsOf(chosenStates, kind)
    return words ? all.filter((item) => item.label.toLowerCase().includes(words)) : all
  }, [chosenStates, kind, query])
  useEffect(() => setShown(PAGE), [kind, query, states])

  const visibleStates = inventory.states.filter((state) =>
    state.name.toLowerCase().includes(stateQuery.trim().toLowerCase()),
  )
  const allMatchesSelected = matches.length > 0 && matches.every((item) => selected.has(item.key))
  const toggle = (key: string) => {
    const next = new Set(selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    onSelected(next)
  }
  const toggleState = (abbr: string) => {
    const removing = states.includes(abbr)
    setStates(removing ? states.filter((item) => item !== abbr) : [...states, abbr])
    if (removing) onSelected(new Set([...selected].filter((key) => !key.startsWith(`${abbr}|`))))
  }

  const counts = (state: InventoryState) =>
    state.places.length + state.subdivisions.length + state.zips.length

  return (
    <div className="la-zillow-coverage">
      <ChoiceCard
        title="U.S. States"
        description="Select one or more states to reveal every city, town, and ZIP code in them."
        query={stateQuery}
        onQuery={setStateQuery}
        queryLabel="Find a state"
        placeholder="Search states..."
        filters={
          <>
            <IconAction label="Clear states" disabled={!states.length} onClick={() => (setStates([]), onSelected(new Set()))}>
              <Icon name="clear" size={16} />
            </IconAction>
            <IconAction
              label="Select all states"
              disabled={states.length === inventory.states.length}
              onClick={() => setStates(inventory.states.map((state) => state.abbr))}
            >
              <Icon name="selectAll" size={16} />
            </IconAction>
          </>
        }
        empty={visibleStates.length ? undefined : 'No states match this search.'}
      >
        {visibleStates.map((state) => (
          <ChoiceTile
            key={state.abbr}
            fill
            label={`${state.name} · ${counts(state).toLocaleString()}`}
            selected={states.includes(state.abbr)}
            onClick={() => toggleState(state.abbr)}
          />
        ))}
      </ChoiceCard>

      {chosenStates.length > 0 && (
        <ChoiceCard
          title={`Locations · ${selected.size.toLocaleString()} selected`}
          description={`${matches.length.toLocaleString()} ${kind === 'all' ? 'locations' : ZILLOW_KIND_LABELS[kind].toLowerCase()} in ${chosenStates.length} ${chosenStates.length === 1 ? 'state' : 'states'}.`}
          query={query}
          onQuery={setQuery}
          queryLabel="Find a location"
          placeholder="Search locations or ZIP codes..."
          filters={
            <>
              <CustomSelect
                label="Location type"
                value={kind}
                onChange={(value) => setKind(value as ZillowLocationKind | 'all')}
                options={[
                  { value: 'all', label: 'All location types' },
                  ...PICKABLE_KINDS.map((item) => ({ value: item, label: ZILLOW_KIND_LABELS[item] })),
                ]}
              />
              <IconAction label="Clear locations" disabled={!selected.size} onClick={() => onSelected(new Set())}>
                <Icon name="clear" size={16} />
              </IconAction>
              <IconAction
                label={query.trim() ? 'Select all matching locations' : 'Select all locations'}
                disabled={allMatchesSelected}
                onClick={() => onSelected(new Set([...selected, ...matches.map((item) => item.key)]))}
              >
                <Icon name="selectAll" size={16} />
              </IconAction>
            </>
          }
          empty={matches.length ? undefined : 'No locations match this search.'}
        >
          {matches.slice(0, shown).map((item) => (
            <ChoiceTile
              key={item.key}
              fill
              prefix={item.state}
              label={item.label}
              selected={selected.has(item.key)}
              onClick={() => toggle(item.key)}
            />
          ))}
        </ChoiceCard>
      )}
      {chosenStates.length > 0 && matches.length > shown && (
        <button type="button" className="la-scraper-action la-zillow-more" onClick={() => setShown(shown + PAGE * 4)}>
          Show more ({(matches.length - shown).toLocaleString()} not shown)
        </button>
      )}

    </div>
  )
}
