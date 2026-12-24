import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { fmtClock } from './lib/dates'

export const startOfDay = value => { const d = new Date(value); return new Date(d.getFullYear(), d.getMonth(), d.getDate()) }
export const addDays = (day, n) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n)
export const weekStart = day => addDays(day, -((day.getDay() + 6) % 7))
export const sameDay = (value, day) => +startOfDay(value) === +day
const statusLabels = { requested: 'Requested', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show', rescheduled: 'Rescheduled' }
const isClosed = visit => ['cancelled', 'no_show', 'rescheduled'].includes(visit.status)
const hourLabel = hour => new Date(2000, 0, 1, hour).toLocaleTimeString('en-IN', { hour: 'numeric' })

// Two visits of one therapist at the same time go on two lines, so no visit hides another.
function stack(visits) {
  const ends = []
  return visits.map(visit => {
    const start = +new Date(visit.start)
    let line = ends.findIndex(end => end <= start)
    if (line < 0) line = ends.length
    ends[line] = +new Date(visit.end)
    return { ...visit, line }
  })
}

// A week to choose from, and the chosen day with one line for each therapist.
// visits: { id, start, end, patient, therapistId, therapist, status }
export default function DayBoard({ visits, day, onDay, selected, onPick }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer) }, [])
  const today = startOfDay(now), monday = weekStart(day)
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  const list = visits.filter(x => sameDay(x.start, day)).sort((a, b) => new Date(a.start) - new Date(b.start))
  const count = test => list.filter(test).length
  const lanes = [...list.reduce((map, x) => map.set(x.therapistId || '', { name: x.therapist || 'Not assigned', rows: [...(map.get(x.therapistId || '')?.rows || []), x] }), new Map()).entries()]
    .map(([id, lane]) => ({ id, name: lane.name, rows: stack(lane.rows) })).sort((a, b) => a.name.localeCompare(b.name))
  const hourOf = value => (new Date(value) - day) / 3600000
  const from = Math.max(0, Math.min(9, ...list.map(x => Math.floor(hourOf(x.start)))))
  const to = Math.min(24, Math.max(18, ...list.map(x => Math.ceil(hourOf(x.end)))))
  const at = value => Math.min(100, Math.max(0, (hourOf(value) - from) / (to - from) * 100))
  const hours = Array.from({ length: to - from }, (_, i) => from + i)
  const showNow = +day === +today && hourOf(now) > from && hourOf(now) < to

  return <section className="board" aria-label="Day board">
    <div className="board-week">
      <button type="button" className="board-step" aria-label="Previous week" onClick={() => onDay(addDays(day, -7))}><ChevronLeft size={20}/></button>
      {week.map(date => { const total = visits.filter(x => sameDay(x.start, date) && !isClosed(x)).length; return <button key={+date} type="button" className={+date === +today ? 'board-day is-today' : 'board-day'} aria-pressed={+date === +day} aria-label={`${date.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}, ${total} ${total === 1 ? 'visit' : 'visits'}`} onClick={() => onDay(date)}>
        <span>{date.toLocaleDateString('en-IN', { weekday: 'short' })}</span><strong>{date.getDate()}</strong><small>{total || ''}</small></button> })}
      <button type="button" className="board-step" aria-label="Next week" onClick={() => onDay(addDays(day, 7))}><ChevronRight size={20}/></button>
    </div>
    <div className="board-head">
      <h2>{+day === +today ? 'Today, ' : ''}{day.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
      <p><span><b>{count(x => !isClosed(x))}</b> booked</span> <span><b>{count(x => x.status === 'completed')}</b> completed</span> <span><b>{count(isClosed)}</b> cancelled or no-show</span></p>
      {+day !== +today && <button type="button" className="admin-mini" onClick={() => onDay(today)}>Go to today</button>}
    </div>
    {list.length > 0 && <div className="board-scroll"><div className="board-grid" style={{ '--hours': to - from }}>
      <div className="board-hours" aria-hidden="true">{hours.map(hour => <span key={hour}>{hourLabel(hour)}</span>)}</div>
      {lanes.map(lane => <div key={lane.id} className="board-lane">
        <strong>{lane.name}<small>{lane.rows.filter(x => !isClosed(x)).length} {lane.rows.filter(x => !isClosed(x)).length === 1 ? 'visit' : 'visits'}</small></strong>
        <div className="board-track" style={{ height: (Math.max(...lane.rows.map(x => x.line)) + 1) * 70 + 10 }}>
          {lane.rows.map(x => <button key={x.id} type="button" className={`board-visit ${x.status}`} aria-pressed={selected === x.id} title={`${x.patient}, ${fmtClock(x.start)} – ${fmtClock(x.end)}, ${statusLabels[x.status] || x.status}`}
            style={{ left: `${at(x.start)}%`, width: `calc(${at(x.end) - at(x.start)}% - 3px)`, top: x.line * 70 + 8 }} onClick={() => onPick(x.id)}><b>{x.patient}</b><small>{fmtClock(x.start)}</small></button>)}
        </div></div>)}
      {showNow && <div className="board-now" style={{ '--at': at(now) / 100 }}><span>{fmtClock(now)}</span></div>}
    </div></div>}
  </section>
}
