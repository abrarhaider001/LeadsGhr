import { cn } from './lib/utils'

/*
 * Sidebar icons in the LeadsGhr duotone line style (owner-approved 2026-11-22): every icon is an outline on a
 * 24 px grid with a 1.8 px stroke, drawn in the menu text colour (currentColor, so the open item turns with its
 * text), plus ONE accent part in the brand colour (--ui-color-primary). Both colours come from the design tokens,
 * so the icons follow the light and dark themes. Email Sending uses the Mailer plane (green upper wing) and Email
 * Tracking the Tracker double tick (green "opened" tick).
 *
 * To add a sidebar tab, add its icon here as { base, accent } in the same style (see AGENTS.md, "Sidebar icons").
 * Paths starting with "F:" are filled shapes instead of lines.
 */
const ICONS = {
  dashboard: { base: ['M4 4h6v6H4z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z'], accent: ['M14 4h6v6h-6z'] },
  pipeline: {
    base: ['M4 4h4v4H4z', 'M10 16h4v4h-4z', 'M8 6h6a4 4 0 0 1 4 4v1', 'M6 8v4a4 4 0 0 0 4 4'],
    accent: ['M16 11h4v4h-4z'],
  },
  crawler: {
    base: [
      'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z',
      'M3 12h18',
      'M12 3c-3 3-3 15 0 18',
      'M12 3c3 3 3 15 0 18',
    ],
    accent: ['F:M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z'],
  },
  newSearch: {
    base: ['M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z', 'M15.5 15.5 20 20'],
    accent: ['M10.5 7.8v5.4', 'M7.8 10.5h5.4'],
  },
  nicheLibrary: {
    base: ['M4 5h5v15H4z', 'M9 5h5v15H9z'],
    accent: ['M15.5 6.2l3.6-1 3 13.6-3.6 1z'],
  },
  email: {
    base: ['M3.5 6.5h17v12h-17z', 'M3.5 7.5l8.5 6 8.5-6'],
    accent: ['F:M12 10.6a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z'],
  },
  emailFiltering: { base: ['M4 5h16l-6 7v5l-4 2v-7z'], accent: ['M17 17h4', 'M19 15v4'] },
  emailValidation: {
    base: ['M3 6h14v11H3z', 'M3 7l7 5 7-5'],
    accent: ['M15 18.5l2.2 2.2 4.3-4.7'],
  },
  emailSpamCheck: { base: ['M8 3h8l5 5v8l-5 5H8l-5-5V8z'], accent: ['M12 8v5', 'M12 16.5h.01'] },
  emailSending: { base: ['M21 3 10.5 13.5 13.5 21z'], accent: ['M21 3 3 10.5l7.5 3z'] },
  emailTemplates: {
    base: ['M6 3.5h8.5L18 7v13.5H6z', 'M14.5 3.5V7H18', 'M9 11h6', 'M9 14.5h6'],
    accent: ['M9 18h4.5'],
  },
  extensions: {
    base: [
      'M9 6.2h2.1',
      'M14.7 6.2H16a2 2 0 0 1 2 2v2.2',
      'M18 13.4V16a2 2 0 0 1-2 2h-2.3',
      'M10.8 18H8a2 2 0 0 1-2-2v-2.2',
      'M6 11V8.2a2 2 0 0 1 2-2h1',
      'M12 9.6v4.8',
      'M9.6 12h4.8',
    ],
    accent: ['F:M11.1 3.4a1.8 1.8 0 0 1 3.6 0v2.8h-3.6z'],
  },
  emailTracking: { base: ['M1.8 12.6l4.6 4.6L15.2 7'], accent: ['M11 16l1.2 1.2L22.2 7'] },
  // LeadsGhr Scraper (owner-chosen R2, 2026-11-24): the robot head of the extension icon in outline, with green eyes
  // and antenna light (outline, not solid, so the green eyes still show when the open item turns the icon green).
  scraper: {
    base: [
      'M7 9h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3z',
      'M12 9V6.4',
      'M1.8 13v3',
      'M22.2 13v3',
      'M10 17h4',
    ],
    accent: [
      'F:M12 2.6a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4z',
      'F:M9 11.9a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z',
      'F:M15 11.9a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z',
    ],
  },
  leads: {
    base: ['M9 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6z', 'M3.5 20a5.5 5.5 0 0 1 11 0'],
    accent: ['M16 5.5a2.8 2.8 0 0 1 0 5.4', 'M17.5 14a5 5 0 0 1 3 5.5'],
  },
  runs: { base: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z'], accent: ['M12 7v5l3.5 2'] },
  profiles: { base: ['M6 3h9l4 4v14H6z', 'M15 3v4h4'], accent: ['M9 12h7', 'M9 16h5'] },
  exports: { base: ['M4 15v5h16v-5'], accent: ['M12 3v12', 'M7.5 10.5 12 15l4.5-4.5'] },
  compliance: {
    base: ['M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z'],
    accent: ['M8.8 12l2.2 2.2 4.2-4.4'],
  },
  settings: {
    base: [
      'M12 2.8l2 2.1 2.9-.4.6 2.8 2.5 1.5-1.2 2.7 1.2 2.7-2.5 1.5-.6 2.8-2.9-.4-2 2.1-2-2.1-2.9.4-.6-2.8-2.5-1.5 1.2-2.7-1.2-2.7 2.5-1.5.6-2.8 2.9.4z',
    ],
    accent: ['M12 9.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 1 0 0-5.6z'],
  },
  // Settings → Pricing: a price tag, with the hole in the brand colour.
  pricing: {
    base: ['M4 8.5V4h4.5L20 15.5 15.5 20 4 8.5z'],
    accent: ['F:M7.2 6.2a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6z'],
  },
  // Settings → Roles and permissions: a person and a short list, last line in the brand colour.
  roles: {
    base: [
      'M8 5.2a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 1 0 0-4.8z',
      'M3.6 19.2a4.4 4.4 0 0 1 8.8 0',
      'M15 9.5h5.5',
      'M15 13h5.5',
    ],
    accent: ['M15 16.5h3.5'],
  },
  // Settings → Users (admin licenses only): two people with a green plus.
  users: {
    base: ['M9 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6z', 'M3.5 20a5.5 5.5 0 0 1 11 0', 'M16.2 5.8a2.6 2.6 0 1 1 0 5.2'],
    accent: ['M18.5 14.2v5', 'M16 16.7h5'],
  },
} satisfies Record<string, { base: string[]; accent: string[] }>

export type NavIconName = keyof typeof ICONS

function Part({ d, colour }: { d: string; colour: string }) {
  return d.startsWith('F:') ? (
    <path d={d.slice(2)} stroke="none" style={{ fill: colour }} />
  ) : (
    <path
      d={d}
      fill="none"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ stroke: colour }}
    />
  )
}

/** A sidebar icon: outline in the text colour, one accent part in the brand colour. */
export function NavIcon({
  name,
  size = 18,
  className,
}: {
  name: NavIconName
  size?: number
  className?: string
}) {
  const icon = ICONS[name]
  return (
    <svg
      className={cn('la-nav-icon', className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      {icon.base.map((d) => (
        <Part key={d} d={d} colour="currentColor" />
      ))}
      {icon.accent.map((d) => (
        <Part key={d} d={d} colour="var(--ui-color-primary)" />
      ))}
    </svg>
  )
}
