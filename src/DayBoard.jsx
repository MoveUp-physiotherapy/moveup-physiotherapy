import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { fmtClock } from './lib/dates'
import { dayOf, nowhere } from './lib/hours'
import { useLook } from './lib/look'
import { useRoom } from './lib/useRoom'
import './hours.css'

export const startOfDay = value => { const d = new Date(value); return new Date(d.getFullYear(), d.getMonth(), d.getDate()) }
export const addDays = (day, n) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n)
export const weekStart = day => addDays(day, -((day.getDay() + 6) % 7))
export const sameDay = (value, day) => +startOfDay(value) === +day
const statusLabels = { requested: 'Requested', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show', rescheduled: 'Rescheduled' }
const isClosed = visit => ['cancelled', 'no_show', 'rescheduled'].includes(visit.status)
const legend = [['requested', ['requested']], ['confirmed', ['confirmed']], ['completed', ['completed']], ['cancelled', ['cancelled', 'no_show', 'rescheduled']]]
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

// For the columns of the blue design: visits at the same time share the width, all others keep the full width.
function sideBySide(rows) {
  const groups = []
  rows.forEach(visit => {
    const last = groups.at(-1)
    if (last && +new Date(visit.start) < last.end) { last.rows.push(visit); last.end = Math.max(last.end, +new Date(visit.end)) }
    else groups.push({ rows: [visit], end: +new Date(visit.end) })
  })
  return groups.flatMap(group => { const placed = stack(group.rows), across = Math.max(...placed.map(x => x.line)) + 1; return placed.map(x => ({ ...x, across })) })
}
const initials = name => name.replace(/^dr\.?\s+/i, '').split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase()
const HOURS_HIGH = [26, 76] // smallest and largest height of one hour in the columns
const WEEK_VISIT = 52 // height of one visit in the week, with the gap below it

// The visit shown beside the board: the pressed one, or else the next open one of the day.
export function shownVisit(visits, picked) {
  const now = new Date()
  return visits.find(x => x.id === picked) || visits.find(x => (x.status === 'requested' || x.status === 'confirmed') && new Date(x.scheduled_end) >= now) || visits[0]
}

function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer) }, [])
  return now
}

export function ViewSwitch({ view, onView }) {
  return <div className="activity-views view-switch" role="group" aria-label="View">{[['day', 'Day'], ['week', 'Week'], ['list', 'List']].map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => onView(key)}>{label}</button>)}</div>
}

// Seven days side by side. Each day lists its visits in order of time.
export function WeekBoard({ visits, day, onDay, onOpenDay, onPick }) {
  const today = startOfDay(useNow()), monday = weekStart(day), sunday = addDays(monday, 6)
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map(date => ({ date, rows: visits.filter(x => sameDay(x.start, date)).sort((a, b) => new Date(a.start) - new Date(b.start)) }))
  const all = days.flatMap(x => x.rows)
  // On a phone the days are below each other, so start at today and not at Monday.
  const board = useRef(null), [grid, room] = useRoom()
  const [phone, fits] = [window.innerWidth <= 760, Math.max(3, Math.floor((room - 90) / WEEK_VISIT))]
  useEffect(() => { if (window.innerWidth <= 760) board.current.querySelector('.is-today')?.scrollIntoView() }, [])
  const month = date => date.toLocaleDateString('en-IN', { month: 'long' })
  return <section className="board" aria-label="Week board" ref={board}>
    <div className="board-head week-head">
      <button type="button" className="board-step" aria-label="Previous week" onClick={() => onDay(addDays(day, -7))}><ChevronLeft size={20}/></button>
      <h2>{monday.getDate()}{month(monday) === month(sunday) ? '' : ` ${month(monday)}`} to {sunday.getDate()} {month(sunday)}</h2>
      <button type="button" className="board-step" aria-label="Next week" onClick={() => onDay(addDays(day, 7))}><ChevronRight size={20}/></button>
      {+monday !== +weekStart(today) && <button type="button" className="admin-mini" onClick={() => onDay(today)}>Go to this week</button>}
      <p className="week-legend">{legend.map(([key, group]) => <span key={key} className={`admin-status ${key}`}>{key === 'cancelled' ? 'Cancelled or no-show' : statusLabels[key]} {all.filter(x => group.includes(x.status)).length}</span>)}</p>
    </div>
    <div ref={grid} className="week-grid">{days.map(({ date, rows }) => { const total = rows.filter(x => !isClosed(x)).length, limit = phone ? 4 : fits, shown = rows.length > limit ? limit - 1 : rows.length; return <div key={+date} className={+date === +today ? 'week-day is-today' : 'week-day'}>
      <button type="button" className="week-date" aria-label={`Open ${date.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}`} onClick={() => onOpenDay(date)}><span>{date.toLocaleDateString('en-IN', { weekday: 'short' })}</span><strong>{date.getDate()}</strong><small>{total ? `${total} ${total === 1 ? 'visit' : 'visits'}` : ''}</small></button>
      {rows.slice(0, shown).map(x => <button key={x.id} type="button" className={`board-visit ${x.status}`} title={`${x.patient}, ${fmtClock(x.start)} – ${fmtClock(x.end)}, ${x.therapist || 'not assigned'}, ${statusLabels[x.status] || x.status}`} onClick={() => onPick(x)}><small>{fmtClock(x.start)}</small><b>{x.patient}</b><em>{x.therapist || 'Not assigned'}</em></button>)}
      {rows.length > shown && <button type="button" className="week-more" onClick={() => onOpenDay(date)}>+ {rows.length - shown} more</button>}
      {!rows.length && <p>Nothing booked</p>}
    </div> })}</div>
  </section>
}

// A week to choose from, and the chosen day with one line for each therapist.
// visits: { id, start, end, patient, therapistId, therapist, status }
// therapists: { id, full_name }, so a therapist without a visit also has a line.
// team: the working hours and days off. Time outside the hours is striped, and it can still be pressed.
// onBook(therapistId, start): called when an empty time is pressed. Leave it out if the person may not book.
export default function DayBoard({ visits, day, onDay, selected, onPick, therapists = [], team = nowhere, onBook }) {
  const now = useNow()
  const columns = useLook() === 'blue'
  const [free, setFree] = useState(null) // the empty time under the pointer
  const today = startOfDay(now), monday = weekStart(day)
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  const list = visits.filter(x => sameDay(x.start, day)).sort((a, b) => new Date(a.start) - new Date(b.start))
  const count = test => list.filter(test).length
  const empty = +day >= +today ? therapists.map(x => [x.id, { name: x.full_name, rows: [] }]) : []
  const lanes = [...list.reduce((map, x) => map.set(x.therapistId || '', { name: x.therapist || 'Not assigned', rows: [...(map.get(x.therapistId || '')?.rows || []), x] }), new Map(empty)).entries()]
    .map(([id, lane]) => ({ id, name: lane.name, rows: stack(lane.rows), booked: lane.rows.filter(x => !isClosed(x)).length })).sort((a, b) => a.name.localeCompare(b.name))
  const hourOf = value => (new Date(value) - day) / 3600000
  // Hours that are over and had no visit are left out: nobody can book them, and they only make the board longer.
  const over = list.length > 0 && +day < +today
  const works = +day < +today ? [] : lanes.flatMap(lane => dayOf(team, lane.id, day)?.works || [])
  const from = Math.max(0, Math.min(over ? 20 : +day === +today ? Math.min(17, Math.max(9, now.getHours())) : Math.min(9, ...works.map(x => Math.floor(x[0]))), ...list.map(x => Math.floor(hourOf(x.start)))))
  const to = Math.min(24, Math.max(over ? from + 4 : 18, ...works.map(x => Math.ceil(x[1])), ...list.map(x => Math.ceil(hourOf(x.end)))))
  // The columns are as high as the window allows, so the whole day is seen at once.
  const [body, room] = useRoom()
  const HOUR = Math.min(HOURS_HIGH[1], Math.max(HOURS_HIGH[0], Math.floor((room - (onBook && window.innerHeight > 820 ? 62 : 27)) / (to - from))))
  const at = value => Math.min(100, Math.max(0, (hourOf(value) - from) / (to - from) * 100))
  const hours = Array.from({ length: to - from }, (_, i) => from + i)
  // The quarter hour under the pointer, if it is still to come and this therapist has no visit then.
  const freeAt = (lane, event) => {
    if (!onBook || !lane.id || event.target !== event.currentTarget) return null
    const box = event.currentTarget.getBoundingClientRect()
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), from, Math.floor((columns ? (event.clientY - box.top) / box.height : (event.clientX - box.left) / box.width) * (to - from) * 4) * 15)
    const taken = lane.rows.some(x => x.status !== 'cancelled' && new Date(x.start) < +start + 900000 && new Date(x.end) > start)
    return start < now || taken ? null : { lane: lane.id, start }
  }
  // The same presses for a lane and for a column.
  const pressable = lane => ({
    onPointerMove: event => { const next = freeAt(lane, event); if (next?.lane !== free?.lane || +next?.start !== +free?.start) setFree(next) },
    onPointerLeave: () => setFree(null),
    onClick: event => { const next = freeAt(lane, event); setFree(null); if (next) onBook(next.lane, next.start) }
  })
  const daysOf = new Map(lanes.map(lane => [lane.id, dayOf(team, lane.id, day, from, to)]))
  const closedOf = (lane, style) => daysOf.get(lane.id)?.closed.map(([a, b]) => <span key={a} className="board-closed" aria-hidden="true" style={style((a - from) / (to - from) * 100, (b - a) / (to - from) * 100)}/>)
  const noteOf = lane => lane.booked ? `${lane.booked} ${lane.booked === 1 ? 'visit' : 'visits'}${daysOf.get(lane.id)?.state === 'off' ? ', but off' : ''}` : { off: 'Off', closed: 'Not working' }[daysOf.get(lane.id)?.state] || 'Nothing booked'
  const titleOf = x => `${x.patient}, ${fmtClock(x.start)} – ${fmtClock(x.end)}, ${statusLabels[x.status] || x.status}`
  const showNow = +day === +today && hourOf(now) > from && hourOf(now) < to

  return <section className="board" aria-label="Day board">
    <div className="board-week">
      <button type="button" className="board-step" aria-label="Previous week" onClick={() => onDay(addDays(day, -7))}><ChevronLeft size={20}/></button>
      {week.map(date => { const total = visits.filter(x => sameDay(x.start, date) && !isClosed(x)).length; return <button key={+date} type="button" className={+date === +today ? 'board-day is-today' : 'board-day'} aria-pressed={+date === +day} aria-label={`${date.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}, ${total} ${total === 1 ? 'visit' : 'visits'}`} onClick={() => onDay(date)}>
        <span>{date.toLocaleDateString('en-IN', { weekday: 'short' })}</span><strong>{date.getDate()}</strong><small>{total || ''}</small></button> })}
      <button type="button" className="board-step" aria-label="Next week" onClick={() => onDay(addDays(day, 7))}><ChevronRight size={20}/></button>
    </div>
    <div className="board-head">
      <h2>{+day === +today ? 'Today, ' : ''}{day.toLocaleDateString('en-IN', { weekday: +day === +today ? 'long' : 'short', day: 'numeric', month: 'long' })}</h2>
      <p><span><b>{count(x => !isClosed(x))}</b> booked</span> <span><b>{count(x => x.status === 'completed')}</b> completed</span> {count(isClosed) > 0 && <span><b>{count(isClosed)}</b> cancelled or no-show</span>}</p>
      {+day !== +today && <button type="button" className="admin-mini" onClick={() => onDay(today)}>Today</button>}
    </div>
    {columns && lanes.length > 0 && <div className="board-scroll"><div className="cols" style={{ '--cols': lanes.length }}>
      <div className="cols-head">{lanes.map(lane => <strong key={lane.id}><i aria-hidden="true">{initials(lane.name)}</i><span>{lane.name}<small>{noteOf(lane)}</small></span></strong>)}</div>
      <div ref={body} className="cols-body" style={{ height: (to - from) * HOUR, '--hour': `${HOUR}px` }}>
        <div className="cols-hours" aria-hidden="true">{hours.map(hour => <span key={hour} style={{ top: (hour - from) * HOUR }}>{hourLabel(hour)}</span>)}</div>
        {lanes.map(lane => <div key={lane.id} className={free?.lane === lane.id ? 'cols-track is-free' : 'cols-track'} {...pressable(lane)}>
          {closedOf(lane, (at, size) => ({ insetInline: 0, top: `${at}%`, height: `${size}%` }))}
          {free?.lane === lane.id && <span className="board-free" style={{ top: `${at(free.start)}%` }}>+ Book {fmtClock(free.start)}</span>}
          {sideBySide(lane.rows).map(x => { const height = Math.max(15, (at(x.end) - at(x.start)) / 100 * (to - from) * HOUR - 3); return <button key={x.id} type="button" className={`board-visit ${x.status}${height < 46 ? ' is-short' : ''}${x.across > 1 ? ' is-shared' : ''}`} aria-pressed={selected === x.id} title={titleOf(x)}
            style={{ top: `${at(x.start)}%`, height, left: `calc(${x.line / x.across * 100}% + 4px)`, width: `calc(${100 / x.across}% - 8px)` }} onClick={() => onPick(x.id)}><small>{height < 46 || x.across > 1 ? fmtClock(x.start) : `${fmtClock(x.start)} to ${fmtClock(x.end)}`}</small><b>{x.patient}</b></button> })}
        </div>)}
        {showNow && <div className="cols-now" style={{ top: `${at(now)}%` }}><span>{fmtClock(now)}</span></div>}
      </div></div></div>}
    {!columns && lanes.length > 0 && <div className="board-scroll"><div className="board-grid" style={{ '--hours': to - from }}>
      <div className="board-hours" aria-hidden="true">{hours.map(hour => <span key={hour}>{hourLabel(hour)}</span>)}</div>
      {lanes.map(lane => <div key={lane.id} className="board-lane">
        <strong>{lane.name}<small>{noteOf(lane)}</small></strong>
        <div className={free?.lane === lane.id ? 'board-track is-free' : 'board-track'} style={{ height: (Math.max(0, ...lane.rows.map(x => x.line)) + 1) * 70 + 10 }} {...pressable(lane)}>
          {closedOf(lane, (at, size) => ({ insetBlock: 0, left: `${at}%`, width: `${size}%` }))}
          {free?.lane === lane.id && <span className="board-free" style={{ left: `${at(free.start)}%` }}>+ {fmtClock(free.start)}</span>}
          {lane.rows.map(x => <button key={x.id} type="button" className={`board-visit ${x.status}`} aria-pressed={selected === x.id} title={titleOf(x)}
            style={{ left: `${at(x.start)}%`, width: `calc(${at(x.end) - at(x.start)}% - 3px)`, top: x.line * 70 + 8 }} onClick={() => onPick(x.id)}><b>{x.patient}</b><small>{fmtClock(x.start)}</small></button>)}
        </div></div>)}
      {showNow && <div className="board-now" style={{ '--at': at(now) / 100 }}><span>{fmtClock(now)}</span></div>}
    </div></div>}
    {onBook && +day >= +today && lanes.length > 0 && <p className="board-hint">{columns ? 'Press an empty time to book it. Press a visit to see its details.' : 'Press an empty time to book it.'}</p>}
  </section>
}
