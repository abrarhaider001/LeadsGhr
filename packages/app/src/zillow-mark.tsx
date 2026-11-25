/**
 * The Zillow Scraper mark: an original, simple house drawn in Zillow-style blue (a third-party brand colour, allowed
 * by the design-token test for this file). It is not Zillow's logo.
 */
export function ZillowMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2.6 2.4 10.4a1.2 1.2 0 0 0 .76 2.13H5v7.67c0 .66.54 1.2 1.2 1.2h11.6c.66 0 1.2-.54 1.2-1.2v-7.67h1.84a1.2 1.2 0 0 0 .76-2.13z" fill="#006AFF" />
      <path d="M9.6 21.4v-5.2a2.4 2.4 0 0 1 4.8 0v5.2" fill="none" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}
