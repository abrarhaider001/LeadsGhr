import type { DesktopPreferences } from '@leadsghr/schemas'
import { Button, Input, Label } from '@leadsghr/ui'
import { planById, planSeatLimit, PLANS, type PlanId } from './plans'

/** Settings → Pricing. The owner picks the plan. An organization adds users only up to that plan's seats. */
export function PricingPage({
  preferences,
  onChange,
}: {
  preferences: DesktopPreferences
  onChange: (next: DesktopPreferences) => void
}) {
  const current = preferences.organizationPlan

  function choose(id: PlanId) {
    if (id === current) return
    onChange({ ...preferences, organizationPlan: id })
  }

  return (
    <div className="la-pricing">
      <p className="la-pricing-lead">
        Basic, Expert, Enterprise, and Custom set how many users an organization can add. The owner chooses the plan.
        LeadsGhr does not take a card payment in the app.
      </p>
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
                {seats.toLocaleString()} <small>users</small>
              </p>
              <p>{plan.summary}</p>
              <ul>
                {plan.points.map((point) => (
                  <li key={point}>{point}</li>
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
                    value={preferences.organizationSeatLimit}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      if (!Number.isInteger(next) || next < 1 || next > 10000) return
                      onChange({ ...preferences, organizationSeatLimit: next })
                    }}
                  />
                </div>
              ) : null}
              <Button type="button" variant={selected ? 'secondary' : 'default'} disabled={selected} onClick={() => choose(plan.id)}>
                {selected ? 'Current plan' : 'Use this plan'}
              </Button>
            </article>
          )
        })}
      </div>
      <p className="la-pricing-note">
        This organization is on {planById(current).name}: {planSeatLimit(preferences).toLocaleString()} users.
        Organization can add users up to that number. Owner is not limited.
      </p>
    </div>
  )
}
