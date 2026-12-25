import { supabase } from './supabase'

const start = date => new Date(date.getFullYear(), date.getMonth(), date.getDate())
export const periodLabels = { day: 'Day', week: 'Week', month: 'Month' }

// The day, the week from Monday, or the month that holds this date. `to` is the first moment after it.
export function periodRange(kind, date) {
  const d = start(date)
  if (kind === 'day') return [d, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)]
  if (kind === 'week') {
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7)
    return [monday, new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7)]
  }
  return [new Date(d.getFullYear(), d.getMonth(), 1), new Date(d.getFullYear(), d.getMonth() + 1, 1)]
}
export const movePeriod = (kind, date, step) => {
  const [from] = periodRange(kind, date)
  return kind === 'month' ? new Date(from.getFullYear(), from.getMonth() + step, 1) : new Date(from.getFullYear(), from.getMonth(), from.getDate() + step * (kind === 'week' ? 7 : 1))
}
export function periodTitle(kind, date) {
  const [from, to] = periodRange(kind, date)
  if (kind === 'month') return from.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
  if (kind === 'day') return from.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  const last = new Date(to.getFullYear(), to.getMonth(), to.getDate() - 1), short = { day: 'numeric', month: 'short' }
  return `${from.toLocaleDateString('en-IN', short)} to ${last.toLocaleDateString('en-IN', { ...short, year: 'numeric' })}`
}

// Only closed shifts count. A shift without a Time Out has no known length until the owner corrects it.
export const shiftMinutes = shift => shift.state === 'closed' ? Math.round((new Date(shift.time_out) - new Date(shift.time_in)) / 60000) : 0
export const totalMinutes = shifts => shifts.reduce((sum, shift) => sum + shiftMinutes(shift), 0)
export const daysPresent = shifts => new Set(shifts.map(shift => start(new Date(shift.time_in)).getTime())).size
export const hoursText = minutes => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`

// A therapist's visits. Home visits also carry the time of leaving.
export async function loadVisits(role, period) {
  const [visits, outs] = await Promise.all([supabase.rpc('therapist_visits', { p_role: role, ...period }),
    role === 'visiting_therapist' ? supabase.rpc('my_check_outs', period) : { data: {}, error: null }])
  const error = visits.error || outs.error
  return error ? { data: null, error } : { data: visits.data.map(x => ({ ...x, checked_out_at: outs.data[x.id] || null })), error: null }
}
export const minutesBetween = (from, to) => Math.max(0, Math.round((new Date(to) - new Date(from)) / 60000))
