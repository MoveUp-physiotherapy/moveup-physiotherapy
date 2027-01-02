import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { toDateInput } from './dates'

export const weekDays = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']]
export const clock = value => new Date(`2000-01-01T${value}`).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
export const nowhere = { hours: [], off: [] }

// The working hours of the team and the days off between two days. again: anything that changes when it must be read again.
export function useTeamHours(role, from, to, again) {
  const [data, setData] = useState(nowhere)
  const [first, last] = [toDateInput(from), toDateInput(to)]
  const load = useCallback(async () => {
    const { data: next } = await supabase.rpc('team_hours', { p_role: role, p_from: first, p_to: last })
    if (next) setData(next)
  }, [role, first, last])
  useEffect(() => { load() }, [load, again])
  return [data, load]
}

const number = value => Number(value.slice(0, 2)) + Number(value.slice(3, 5)) / 60

// The day of one person, in hours: open [[9, 13], [16, 18]] and the rest of the time between from and to as closed.
// Null when no hours are written for this person, so that nothing is said about them.
export function dayOf({ hours, off }, user, day, from = 0, to = 24) {
  const mine = hours.filter(x => x.user === user)
  if (!mine.length) return null
  const today = toDateInput(day), works = mine.filter(x => x.day === day.getDay()).map(x => [number(x.from), number(x.to)])
  const away = off.filter(x => x.user === user && x.starts_on <= today && x.ends_on >= today).map(x => [x.from ? number(x.from) : 0, x.to ? number(x.to) : 24])
  const open = away.reduce((list, [a, b]) => list.flatMap(([x, y]) => [[x, Math.min(y, a)], [Math.max(x, b), y]].filter(([m, n]) => m < n)), works)
  const closed = []
  let at = from
  open.forEach(([x, y]) => { if (x > at) closed.push([at, Math.min(x, to)]); at = Math.max(at, y) })
  if (at < to) closed.push([at, to])
  return { open, closed: closed.filter(([x, y]) => x < y), works, state: open.length ? 'open' : works.length ? 'off' : 'closed' }
}

// Could this patient take the time of this visit? Used when a visit is cancelled.
export function suits(wait, visit) {
  const start = new Date(visit.scheduled_start), end = new Date(visit.scheduled_end), time = d => d.toTimeString().slice(0, 5)
  return start > new Date() && wait.patient_id !== visit.patient_id && wait.visit_type === visit.visit_type && (!wait.therapist_id || wait.therapist_id === visit.therapist_id)
    && (!wait.weekdays.length || wait.weekdays.includes(start.getDay())) && wait.minutes * 60000 <= end - start && (!wait.from || time(end) > wait.from) && (!wait.to || time(start) < wait.to)
}
export function waitingHint(waiting, visit) {
  const names = waiting.filter(x => suits(x, visit)).map(x => x.patient)
  return names.length ? ` ${names.slice(0, 2).join(' and ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''} ${names.length === 1 ? 'is' : 'are'} waiting for a time like this. See Waiting list in Bookings.` : ''
}
