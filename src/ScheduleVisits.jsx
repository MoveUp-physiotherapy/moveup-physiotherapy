import { useState } from 'react'
import { Sheet } from './DeskShell'
import { fmtClock, fmtDay } from './lib/dates'

// The rules for a changed weekly schedule are in supabase/migrations/20261227090000_change_visit_schedule.sql.
export const countOf = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
// A visit that was cancelled because the weekly days changed is not a missed visit.
export const isMissed = visit => visit.status === 'no_show' || (visit.status === 'cancelled' && !visit.cancelled_by_schedule)
export const busyText = days => days.length ? `The therapist already has another visit on ${days.map(day => fmtDay(`${day}T00:00`)).join(', ')}.` : ''
export const scheduleText = result => [
  result.cancelled && `${countOf(result.cancelled, 'old visit')} cancelled.`,
  `${countOf(result.created, 'new visit')} added.`,
  result.updated && `${countOf(result.updated, 'coming visit')} updated.`,
  result.by_hand && `${countOf(result.by_hand, 'visit')} changed by hand ${result.by_hand === 1 ? 'was' : 'were'} not fully updated.`,
  result.late && 'The visit of today keeps its time, because the new time has passed.',
  result.busy.length && `${busyText(result.busy)} Please check ${result.busy.length === 1 ? 'this day' : 'these days'}.`
].filter(Boolean).join(' ')

// The one question before the weekly days change or end. The visits of the removed days are ticked already.
export default function ScheduleVisits({ visits, name, days, stop, busy, error, onClose, onSubmit }) {
  const [ticked, setTicked] = useState(() => new Set(visits.filter(x => x.removed).map(x => x.id)))
  const toggle = id => setTicked(current => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next })
  const all = ticked.size === visits.length
  const cancelText = `cancel ${countOf(ticked.size, 'visit')}`
  const intro = stop
    ? `No new weekly visits will be made for ${name}. ${visits.length ? 'The ticked visits will be cancelled.' : 'There are no coming visits to cancel.'} Completed visits and payments stay.`
    : `The new days of ${name} are ${days}. ${visits.length === 1 ? 'This coming visit is' : 'These coming visits are'} on other days. The ticked visits will be cancelled.${visits.some(x => !x.removed) ? ' A visit without a tick was moved by hand or is left from an earlier change. Tick it if you do not need it.' : ''}`
  return <Sheet title={stop ? 'Stop weekly visits?' : 'Cancel the visits on the old days?'} intro={intro} busy={busy} error={error} onClose={onClose} onSubmit={() => onSubmit([...ticked])}
    submitLabel={stop ? `Stop${ticked.size ? ` and ${cancelText}` : ' weekly visits'}` : ticked.size ? `Save and ${cancelText}` : 'Save and keep these visits'}>
    {visits.length > 1 && <button type="button" className="linklike" disabled={busy} onClick={() => setTicked(new Set(all ? [] : visits.map(x => x.id)))}>{all ? 'Untick all' : 'Tick all'}</button>}
    <div className="schedule-visits">{visits.map(x => <label key={x.id}><input type="checkbox" checked={ticked.has(x.id)} disabled={busy} onChange={() => toggle(x.id)}/>
      <span>{fmtDay(x.start)}<small>{fmtClock(x.start)}</small></span></label>)}</div>
  </Sheet>
}
