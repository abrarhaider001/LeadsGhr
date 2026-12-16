import { useEffect, useMemo, useState } from 'react'
import { EmptyState, Icon, NavIcon, type NavIconName } from '@leadsghr/ui'
import type { CrawlRunSummary, DashboardSource, DashboardStats } from '@leadsghr/schemas'
import { ZillowMark } from './zillow-mark'

type DashboardBridge = { dashboardStats(): Promise<DashboardStats> }
const bridge = () => (window as Window & { leadsGhrDesktop?: Partial<DashboardBridge> }).leadsGhrDesktop

/** How often the dashboard refreshes while it is open (it also refreshes when the runs list changes). */
const REFRESH_MS = 30_000
const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']

/** Each run or event shows the icon of the tool or extension it came from, the same icons as the sidebar. */
const SOURCES: Record<DashboardSource, { label: string; icon?: NavIconName }> = {
  search: { label: 'New Search', icon: 'newSearch' },
  pipeline: { label: 'Pipeline', icon: 'pipeline' },
  scraper: { label: 'LeadsGhr Scraper', icon: 'scraper' },
  zillow: { label: 'Zillow Scraper' },
  export: { label: 'Exports', icon: 'exports' },
}

function SourceIcon({ tool }: { tool: DashboardSource }) {
  const source = SOURCES[tool]
  return (
    <span className="la-dash-src" title={source.label} aria-label={source.label} role="img">
      {source.icon ? <NavIcon name={source.icon} size={17} /> : <ZillowMark size={17} />}
    </span>
  )
}

const percentChange = (now: number, before: number) =>
  before ? `${now >= before ? '+' : ''}${Math.round(((now - before) / before) * 100)}%` : now ? 'new' : '0%'
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).toUpperCase()

function Bone({ className }: { className: string }) {
  return <span className={`la-dash-bone ${className}`} />
}

/** Placeholder blocks in the dashboard's own layout, shown until the local summary arrives. */
function DashboardSkeleton() {
  return (
    <div className="la-dash" role="status" aria-label="Loading your dashboard" aria-busy="true">
      <div className="la-dash-two">
        <section className="la-dash-card" aria-hidden="true">
          <Bone className="la-dash-bone-title" />
          <Bone className="la-dash-bone-sub" />
          <Bone className="la-dash-bone-chart" />
        </section>
        <div className="la-dash-tiles" aria-hidden="true">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="la-dash-tile is-soft la-dash-skel-tile">
              <Bone className="la-dash-bone-pill" />
              <Bone className="la-dash-bone-mark" />
              <Bone className="la-dash-bone-label" />
              <Bone className="la-dash-bone-num" />
              <Bone className="la-dash-bone-hint" />
            </div>
          ))}
        </div>
      </div>
      <div className="la-dash-two">
        <section className="la-dash-card" aria-hidden="true">
          <Bone className="la-dash-bone-title" />
          <div className="la-dash-skel-heat">
            {Array.from({ length: 7 * 20 }, (_, index) => (
              <i key={index} className="la-dash-bone la-dash-cell" />
            ))}
          </div>
        </section>
        <section className="la-dash-card" aria-hidden="true">
          <Bone className="la-dash-bone-title" />
          <Bone className="la-dash-bone-sub" />
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="la-dash-skel-state">
              <Bone className="la-dash-bone-state" />
              <Bone className="la-dash-bone-bar" />
              <Bone className="la-dash-bone-count" />
            </div>
          ))}
        </section>
      </div>
      <div className="la-dash-bottom">
        <section className="la-dash-card" aria-hidden="true">
          <Bone className="la-dash-bone-title" />
          {Array.from({ length: 5 }, (_, index) => (
            <Bone key={index} className="la-dash-bone-row" />
          ))}
        </section>
        <section className="la-dash-card" aria-hidden="true">
          <Bone className="la-dash-bone-title" />
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="la-dash-skel-event">
              <Bone className="la-dash-bone-mark" />
              <span>
                <Bone className="la-dash-bone-label" />
                <Bone className="la-dash-bone-hint" />
              </span>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}

/** Results per month: a line over the last 12 months, scaled to the busiest month. */
function MonthChart({ monthly }: { monthly: DashboardStats['monthly'] }) {
  const width = 760
  const height = 150
  const top = Math.max(10, ...monthly.map((month) => month.count))
  const step = Math.pow(10, Math.floor(Math.log10(top)))
  const max = Math.ceil(top / step) * step
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((part) => Math.round(max * part))
  const gap = (width - 60) / (monthly.length - 1)
  const points = monthly.map((month, index) => ({ x: 44 + index * gap, y: height - (month.count / max) * (height - 10), month }))
  return (
    <svg className="la-dash-chart" viewBox={`0 0 ${width} 175`} role="img" aria-label="Leads found per month, last 12 months">
      {ticks.map((tick) => {
        const y = height - (tick / max) * (height - 10)
        return (
          <g key={tick}>
            <line className="la-dash-grid" x1="38" x2={width} y1={y} y2={y} />
            <text className="la-dash-axis" x="0" y={y + 4}>
              {tick.toLocaleString()}
            </text>
          </g>
        )
      })}
      <polyline className="la-dash-line" points={points.map((point) => `${point.x},${point.y}`).join(' ')} />
      {points.map((point) => (
        <g key={point.month.month}>
          <circle className="la-dash-point" cx={point.x} cy={point.y} r="3.5">
            <title>{`${point.month.month}: ${point.month.count.toLocaleString()} leads`}</title>
          </circle>
          <text className="la-dash-axis" textAnchor="middle" x={Math.min(point.x, width - 14)} y="170">
            {MONTH_LETTERS[Number(point.month.month.slice(5, 7)) - 1]}
          </text>
        </g>
      ))}
    </svg>
  )
}

/** One square per day for the last year (weeks as columns, Sunday on top), shaded by leads found that day. */
function ActivityGrid({ daily }: { daily: DashboardStats['daily'] }) {
  const { cells, months, weeks } = useMemo(() => {
    const first = new Date(`${daily[0]?.date ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`)
    const pad = first.getUTCDay()
    const counts = daily.map((day) => day.count).filter(Boolean).sort((a, b) => a - b)
    // Shades by quartile of the active days, so a few large days do not wash out the rest.
    const cut = (part: number) => counts[Math.floor((counts.length - 1) * part)] ?? 0
    const thresholds = [cut(0.25), cut(0.5), cut(0.75)]
    const level = (count: number) => (!count ? 0 : count <= thresholds[0]! ? 1 : count <= thresholds[1]! ? 2 : count <= thresholds[2]! ? 3 : 4)
    const all: ({ date: string; count: number; level: number } | null)[] = [
      ...Array.from({ length: pad }, () => null),
      ...daily.map((day) => ({ ...day, level: level(day.count) })),
    ]
    const labels: { week: number; name: string }[] = []
    let lastMonth = -1
    all.forEach((cell, index) => {
      if (!cell) return
      const month = Number(cell.date.slice(5, 7))
      if (month !== lastMonth && new Date(`${cell.date}T00:00:00Z`).getUTCDate() <= 7) {
        labels.push({ week: Math.floor(index / 7), name: new Date(`${cell.date}T00:00:00Z`).toLocaleString(undefined, { month: 'short', timeZone: 'UTC' }) })
        lastMonth = month
      }
    })
    return { cells: all, months: labels, weeks: Math.ceil(all.length / 7) }
  }, [daily])
  return (
    <div className="la-dash-heat" role="img" aria-label="Leads found per day over the last year">
      <div />
      <div className="la-dash-heat-months" style={{ gridTemplateColumns: `repeat(${weeks}, 1fr)` }}>
        {months.map((month) => (
          <span key={`${month.week}-${month.name}`} style={{ gridColumn: `${month.week + 1} / span 3` }}>
            {month.name}
          </span>
        ))}
      </div>
      <div className="la-dash-heat-days">
        <span />
        <span>Mon</span>
        <span />
        <span>Wed</span>
        <span />
        <span>Fri</span>
        <span />
      </div>
      <div className="la-dash-heat-cells" style={{ gridTemplateColumns: `repeat(${weeks}, 1fr)` }}>
        {cells.map((cell, index) =>
          cell ? (
            <i key={cell.date} className={`la-dash-cell is-l${cell.level}`} title={`${cell.date}: ${cell.count.toLocaleString()} leads`} />
          ) : (
            <i key={`pad-${index}`} className="la-dash-cell is-pad" />
          ),
        )}
      </div>
    </div>
  )
}

/**
 * Dashboard (owner's choice V3, 2026-11-30): results per month beside four bento number tiles (the Mailer and Tracker
 * page style), the year's activity grid beside the top states, then recent runs of every tool and recent events. All
 * numbers come from local SQLite (leadsghr:dashboard:stats); only LeadsGhr's green theme colours are used.
 */
export function DashboardPage({
  onNavigate,
  crawlRuns,
}: {
  onNavigate(page: string): void
  crawlRuns: CrawlRunSummary[]
  exportCount?: number
  onExport?(id: string): void
}) {
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const load = () =>
      bridge()
        ?.dashboardStats?.()
        .then((next) => active && setStats(next))
        .catch((failure) => active && setError(String(failure).replace(/^Error:\s*(Error invoking remote method '[^']+': )?/, '')))
    void load()
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [crawlRuns])

  if (!stats) {
    if (error)
      return (
        <div className="la-dash">
          <p className="la-mailer-status" role="alert">
            {error}
          </p>
        </div>
      )
    return <DashboardSkeleton />
  }

  const yearTotal = stats.daily.reduce((sum, day) => sum + day.count, 0)
  const activeDays = stats.daily.filter((day) => day.count).length
  const topState = Math.max(1, ...stats.topStates.map((state) => state.count))
  const websiteShare = stats.businesses ? Math.round((stats.withWebsite / stats.businesses) * 100) : 0
  const exportChange = stats.exportsThisWeek - stats.exportsLastWeek

  return (
    <div className="la-dash">
      <div className="la-dash-two">
        <section className="la-dash-card">
          <h3>Results per month</h3>
          <p>Businesses and Zillow agents found across every tool</p>
          <MonthChart monthly={stats.monthly} />
          <div className="la-dash-foot">
            <Icon name="runs" size={14} /> {stats.foundThisMonth.toLocaleString()} this month ·{' '}
            {percentChange(stats.foundThisMonth, stats.foundLastMonth)} than last month
          </div>
        </section>
        <div className="la-dash-tiles">
          <button type="button" className="la-dash-tile is-brand" onClick={() => onNavigate('Runs')}>
            <span className="la-dash-pill">{percentChange(stats.foundThisMonth, stats.foundLastMonth)}</span>
            <span className="la-dash-mark"><NavIcon name="leads" size={22} /></span>
            <span className="la-dash-label">Businesses found</span>
            <strong>{stats.businesses.toLocaleString()}</strong>
            <small>
              <b>+{stats.businessesThisWeek.toLocaleString()}</b> this week
            </small>
          </button>
          <button type="button" className="la-dash-tile is-soft" onClick={() => onNavigate('Leads')}>
            <span className="la-dash-pill">{websiteShare}%</span>
            <span className="la-dash-mark"><NavIcon name="crawler" size={22} /></span>
            <span className="la-dash-label">With a website</span>
            <strong>{stats.withWebsite.toLocaleString()}</strong>
            <small>
              <b className="is-up">{stats.withEmail.toLocaleString()}</b> with an email
            </small>
          </button>
          <button type="button" className="la-dash-tile is-soft" onClick={() => onNavigate('Zillow Scraper')}>
            <span className="la-dash-pill">+{stats.profilesToday.toLocaleString()} today</span>
            <span className="la-dash-mark"><ZillowMark size={22} /></span>
            <span className="la-dash-label">Zillow agents</span>
            <strong>{stats.zillowAgents.toLocaleString()}</strong>
            <small>
              <b className="is-up">{stats.zillowProfiles.toLocaleString()}</b> profiles read
            </small>
          </button>
          <button type="button" className="la-dash-tile is-soft" onClick={() => onNavigate('Exports')}>
            <span className="la-dash-pill">CSV</span>
            <span className="la-dash-mark"><NavIcon name="exports" size={22} /></span>
            <span className="la-dash-label">CSV exports</span>
            <strong>{stats.exports.toLocaleString()}</strong>
            <small>
              <b className={exportChange < 0 ? 'is-down' : 'is-up'}>
                {exportChange >= 0 ? '+' : ''}
                {exportChange}
              </b>{' '}
              than last week
            </small>
          </button>
        </div>
      </div>

      <div className="la-dash-two">
        <section className="la-dash-card">
          <div className="la-dash-head">
            <h3>{yearTotal.toLocaleString()} leads found in the last year</h3>
            <span>{activeDays} active days</span>
          </div>
          <ActivityGrid daily={stats.daily} />
          <div className="la-dash-key">
            <span>Each square is one day: the businesses and Zillow agents found.</span>
            <span>
              Less <i className="la-dash-cell is-l0" />
              <i className="la-dash-cell is-l1" />
              <i className="la-dash-cell is-l2" />
              <i className="la-dash-cell is-l3" />
              <i className="la-dash-cell is-l4" /> More
            </span>
          </div>
        </section>
        <section className="la-dash-card">
          <h3>Top states</h3>
          <p>Results by state</p>
          {stats.topStates.length ? (
            <div className="la-dash-states">
              {stats.topStates.map((state, index) => (
                <div key={state.state}>
                  <span>{state.state}</span>
                  <div className="la-dash-bar">
                    <i className={index < 3 ? '' : 'is-light'} style={{ width: `${Math.max(3, (state.count / topState) * 100)}%` }} />
                  </div>
                  <b>{state.count.toLocaleString()}</b>
                </div>
              ))}
            </div>
          ) : (
            <p>No results yet.</p>
          )}
          <div className="la-dash-foot">
            <Icon name="search" size={14} /> {stats.topStates.length} {stats.topStates.length === 1 ? 'state' : 'states'} shown
          </div>
        </section>
      </div>

      <div className="la-dash-bottom">
        <section className="la-dash-card la-dash-flush">
          <div className="la-dash-pad">
            <div className="la-dash-head">
              <h3>Recent runs</h3>
              <button type="button" onClick={() => onNavigate('Runs')}>
                View all
              </button>
            </div>
            <p>
              <b className="is-up">{crawlRuns.filter((run) => run.status === 'completed').length} completed</b> searches
            </p>
          </div>
          {stats.recentRuns.length ? (
            <table className="la-dash-table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Location</th>
                  <th>Results</th>
                  <th>Completion</th>
                </tr>
              </thead>
              <tbody>
                {stats.recentRuns.map((run) => (
                  <tr key={run.id}>
                    <td>
                      <SourceIcon tool={run.tool} />
                      <b>{run.title}</b>
                    </td>
                    <td>{run.location || '-'}</td>
                    <td>{run.results.toLocaleString()}</td>
                    <td>
                      <div className="la-dash-progress">
                        <small>{run.label}</small>
                        <div className="la-dash-bar is-thin">
                          <i className={run.percent >= 100 ? '' : 'is-light'} style={{ width: `${run.percent}%` }} />
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <EmptyState title="No runs yet" description="Start with New Search or Zillow Scraper." />
          )}
        </section>
        <section className="la-dash-card">
          <h3>Activity</h3>
          <p>
            <b className="is-up">{activeDays}</b> active days this year
          </p>
          <div className="la-dash-timeline">
            {stats.events.map((event) => (
              <div key={`${event.at}-${event.text}`} className="la-dash-event">
                <SourceIcon tool={event.tool} />
                <div>
                  <b>{event.text}</b>
                  <small>{when(event.at)}</small>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
