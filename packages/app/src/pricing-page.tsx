import { useEffect, useState } from 'react'
import type { DesktopPreferences } from '@leadsghr/schemas'
import { BentoGrid, BentoPill, BentoTile, BentoToast, Button, Input, Label, NavIcon } from '@leadsghr/ui'
import { ZillowMark } from './zillow-mark'
import { PLANS, planSeatLimit, type PlanId } from './plans'

/** Settings → Pricing. The owner picks the plan. An organization adds users only up to that plan's seats. */
export function PricingPage({
  preferences,
  canUpdate = true,
  onChange,
}: {
  preferences: DesktopPreferences
  canUpdate?: boolean
  onChange: (next: DesktopPreferences) => void
}) {
  const current = preferences.organizationPlan
  const [seatDraft, setSeatDraft] = useState(String(preferences.organizationSeatLimit))

  useEffect(() => {
    setSeatDraft(String(preferences.organizationSeatLimit))
  }, [preferences.organizationSeatLimit])

  function choose(id: PlanId) {
    if (!canUpdate || id === current) return
    onChange({ ...preferences, organizationPlan: id })
  }

  function commitSeats() {
    const next = Number(seatDraft)
    if (!Number.isInteger(next) || next < 1 || next > 10000) {
      setSeatDraft(String(preferences.organizationSeatLimit))
      return
    }
    if (!canUpdate) return
    if (next !== preferences.organizationSeatLimit) onChange({ ...preferences, organizationSeatLimit: next })
  }

  return (
    <div className="la-pricing">
      <section className="la-pricing-lower" aria-label="What each plan includes">
        <div className="la-pricing-included">
          <h3>Included on every plan</h3>
          <BentoGrid className="la-pricing-bento">
            <BentoTile
              tone="brand"
              className="is-desk"
              title="Desktop app"
              art={
                <BentoToast
                  icon={<NavIcon name="dashboard" size={20} />}
                  title="Stays on this computer"
                  subtitle="Search, pipeline, and exports"
                />
              }
            >
              The app, its database, and every CSV stay on this PC.
            </BentoTile>
            <BentoTile
              className="is-mail"
              title="LeadsGhr Mailer"
              art={
                <>
                  <BentoPill className="la-pricing-float-a">Templates</BentoPill>
                  <BentoPill tone="ink" className="la-pricing-float-b">
                    Gmail
                  </BentoPill>
                </>
              }
            >
              Saved templates, sent from your own Gmail.
            </BentoTile>
            <BentoTile
              className="is-track"
              title="LeadsGhr Tracker"
              art={
                <BentoToast
                  icon={<NavIcon name="emailTracking" size={20} />}
                  title="Opened"
                  subtitle="Shown next to the sent mail"
                />
              }
            >
              See when a sent email is opened.
            </BentoTile>
            <BentoTile
              className="is-scrape"
              title="LeadsGhr Scraper"
              art={<BentoPill tone="accent">Business list</BentoPill>}
            >
              Businesses from Google Search, in Chrome.
            </BentoTile>
            <BentoTile
              className="is-zillow"
              title="LeadsGhr Zillow"
              art={
                <BentoPill tone="plain" className="la-pricing-zillow-pill">
                  <ZillowMark size={14} />
                  Zillow
                </BentoPill>
              }
            >
              Agent profiles from Zillow.
            </BentoTile>
          </BentoGrid>
        </div>
        <div className="la-pricing-compare">
          <h3>Seat limits</h3>
          <table>
            <thead>
              <tr>
                <th>Plan</th>
                <th>Organization</th>
                <th>Owner</th>
              </tr>
            </thead>
            <tbody>
              {PLANS.map((plan) => {
                const selected = plan.id === current
                const seats = plan.seats ?? preferences.organizationSeatLimit
                return (
                  <tr key={plan.id} className={selected ? 'is-current' : undefined}>
                    <th scope="row">{plan.name}</th>
                    <td>{seats.toLocaleString()} users</td>
                    <td>Not limited</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p>
            This organization is on {PLANS.find((plan) => plan.id === current)?.name}: {planSeatLimit(preferences).toLocaleString()} users.
          </p>
        </div>
      </section>
      <div className="la-pricing-grid">
        {PLANS.map((plan) => {
          const selected = plan.id === current
          const seats = plan.seats ?? preferences.organizationSeatLimit
          return (
            <article key={plan.id} className={selected ? 'la-pricing-card is-current' : 'la-pricing-card'}>
              <header>
                <h3>{plan.name}</h3>
                {selected ? <span className="la-pricing-current">Current</span> : null}
              </header>
              <p className="la-pricing-seats">
                <span>Users</span>
                <strong>{seats.toLocaleString()}</strong>
              </p>
              <p className="la-pricing-summary">{plan.summary}</p>
              <ul>
                {plan.points.map((point) => (
                  <li key={point}>
                    <Check />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
              {plan.id === 'custom' && selected ? (
                <div className="la-pricing-seats-field">
                  <Label htmlFor="custom-seats">Seat limit</Label>
                  <Input
                    id="custom-seats"
                    type="number"
                    min={1}
                    max={10000}
                    inputMode="numeric"
                    value={seatDraft}
                    readOnly={!canUpdate}
                    onChange={(event) => setSeatDraft(event.target.value)}
                    onBlur={commitSeats}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.currentTarget.blur()
                      }
                    }}
                  />
                </div>
              ) : null}
              <Button
                type="button"
                variant={selected ? 'secondary' : 'default'}
                disabled={selected || !canUpdate}
                aria-current={selected ? 'true' : undefined}
                onClick={() => choose(plan.id)}
              >
                {selected ? 'Current plan' : 'Use this plan'}
              </Button>
            </article>
          )
        })}
      </div>
    </div>
  )
}

function Check() {
  return (
    <svg className="la-pricing-check" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.2 6.4 11 12.5 4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
