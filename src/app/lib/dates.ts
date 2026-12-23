// Day-level dates: "2 Aug", or "today" and "3 days ago" for the list page.

const DAY = 86_400_000
/** "2 Aug". */
export const dayMonth = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
/** "2 Aug 2026". */
export const fullDate = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
/** "today", "yesterday", "3 days ago", "2 weeks ago", then the date. */
export function relativeDay(when: Date, now = new Date()): string {
  const days = Math.round((startOfDay(now).getTime() - startOfDay(when).getTime()) / DAY)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  return fullDate(when)
}
