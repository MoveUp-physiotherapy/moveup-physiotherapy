import { useState } from 'react'
import { CalendarOff, Pencil } from 'lucide-react'
import { Sheet } from './DeskShell'
import Pager from './Pager'
import { supabase } from './lib/supabase'
import { dayStart, fmtClock, fmtDay, toDateInput } from './lib/dates'
import { clock, useTeamHours, weekDays } from './lib/hours'
import './hours.css'

const plain = value => `${value}T00:00`
const offText = x => `${fmtDay(plain(x.starts_on))}${x.ends_on !== x.starts_on ? ` to ${fmtDay(plain(x.ends_on))}` : ''}${x.from ? `, ${clock(x.from)} to ${clock(x.to)}` : ''}`

// Days with the same times stand together: "Mon, Tue, Wed: 9:00 am to 1:00 pm".
function weekText(rows) {
  const groups = new Map()
  weekDays.forEach(([day, name]) => {
    const text = rows.filter(x => x.day === day).map(x => `${clock(x.from)} to ${clock(x.to)}`).join(' and ')
    if (text) groups.set(text, [...(groups.get(text) || []), name.slice(0, 3)])
  })
  return [...groups].map(([text, days]) => [days.join(', '), text])
}

// Usual week and days off of every person who treats patients. Only the owner sees this part.
export default function TeamHours({ staff }) {
  const [data, load] = useTeamHours('owner', dayStart(), dayStart(365))
  const [form, setForm] = useState(null) // { kind: 'week' | 'off' | 'booked', person, ... }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const people = staff.filter(x => x.is_active && (x.is_owner || x.roles.some(role => role.endsWith('_therapist'))))
  const open = next => { setError(''); setForm(next) }
  const set = values => { setError(''); setForm(f => ({ ...f, ...values })) }
  const setDay = (day, values) => set({ week: { ...form.week, [day]: { ...form.week[day], ...values } } })

  const openWeek = person => {
    const mine = data.hours.filter(x => x.user === person.id)
    open({ kind: 'week', person, week: Object.fromEntries(weekDays.map(([day]) => {
      const [one, two] = mine.filter(x => x.day === day)
      return [day, { on: !!one, a: one?.from || '', b: one?.to || '', c: two?.from || '', d: two?.to || '' }]
    })) })
  }
  const copyFirst = () => {
    const first = weekDays.map(([day]) => form.week[day]).find(x => x.on && x.a && x.b)
    if (!first) { setError('Fill one working day first.'); return }
    set({ week: Object.fromEntries(Object.entries(form.week).map(([day, x]) => [day, x.on ? { ...first } : x])) })
  }
  async function call(name, args) {
    setBusy(true); setError('')
    const { data: result, error: failed } = await supabase.rpc(name, args)
    setBusy(false)
    if (failed) { setError(failed.message); return }
    await load()
    return { result }
  }
  async function saveWeek() {
    const half = Object.values(form.week).some(x => x.on && !x.c !== !x.d)
    if (half) { setError('Fill both times of the second part of the day, or leave both empty.'); return }
    const hours = Object.entries(form.week).filter(([, x]) => x.on).flatMap(([day, x]) => [{ day: Number(day), from: x.a, to: x.b }, ...(x.c ? [{ day: Number(day), from: x.c, to: x.d }] : [])])
    if (await call('save_team_hours', { p_user_id: form.person.id, p_hours: hours })) setForm(null)
  }
  async function saveOff() {
    const part = form.part && form.first === form.last
    const done = await call('save_time_off', { p_user_id: form.person.id, p_starts_on: form.first, p_ends_on: form.last, p_from: part ? form.from : null, p_to: part ? form.to : null, p_note: form.note })
    if (done) setForm(done.result.length ? { kind: 'booked', person: form.person, visits: done.result } : null)
  }

  return <>
    <p className="team-note">The board and the booking forms show free times from these hours. A time outside the hours can still be booked, with a warning.</p>
    <ul className="team-list hours-list">{people.map(person => {
      const week = weekText(data.hours.filter(x => x.user === person.id)), off = data.off.filter(x => x.user === person.id)
      return <li key={person.id}>
        <div className="team-who"><strong>{person.full_name}</strong></div>
        <div className="hours-week">{week.length ? week.map(([days, text]) => <p key={text}><b>{days}</b> {text}</p>) : <p>No hours written yet</p>}
          {off.map(x => <p key={x.id} className="hours-off"><span><b>Off</b> {offText(x)}{x.note && ` · ${x.note}`}{x.visits > 0 && <em>{x.visits} {x.visits === 1 ? 'visit is' : 'visits are'} still booked</em>}</span>
            <button type="button" className="linklike" aria-label={`Remove time off of ${person.full_name}, ${offText(x)}`} onClick={() => open({ kind: 'remove', person, off: x })}>Remove</button></p>)}</div>
        <div className="appt-actions"><button type="button" className="admin-mini" onClick={() => openWeek(person)}><Pencil size={15}/> Hours</button><button type="button" className="admin-mini" onClick={() => open({ kind: 'off', person, first: '', last: '', part: false, from: '', to: '', note: '' })}><CalendarOff size={15}/> Time off</button></div>
      </li> })}</ul><Pager count={people.length}/>

    {form?.kind === 'week' && <Sheet title={`Working hours of ${form.person.full_name}`} intro="Tick the working days. Use the second part when there is a break." onClose={() => setForm(null)} onSubmit={saveWeek} busy={busy} error={error} submitLabel="Save hours">
      <div className="week-form">{weekDays.map(([day, name]) => { const x = form.week[day]; return <div key={day} role="group" aria-label={name}>
        <label><input type="checkbox" checked={x.on} onChange={e => setDay(day, { on: e.target.checked })}/>{name}</label>
        {x.on ? <><span><input type="time" required aria-label={`${name}, start`} value={x.a} onChange={e => setDay(day, { a: e.target.value })}/> to <input type="time" required aria-label={`${name}, end`} value={x.b} onChange={e => setDay(day, { b: e.target.value })}/></span>
          <span><input type="time" aria-label={`${name}, second start`} value={x.c} onChange={e => setDay(day, { c: e.target.value })}/> to <input type="time" aria-label={`${name}, second end`} value={x.d} onChange={e => setDay(day, { d: e.target.value })}/></span></> : <span className="week-free">Not working</span>}
      </div> })}</div>
      <button type="button" className="linklike" onClick={copyFirst}>Copy the times of the first working day to all ticked days</button>
    </Sheet>}

    {form?.kind === 'off' && <Sheet title={`Time off for ${form.person.full_name}`} onClose={() => setForm(null)} onSubmit={saveOff} busy={busy} error={error} submitLabel="Save time off"><div className="pf-grid">
      <label>First day<input required type="date" min={toDateInput(dayStart())} value={form.first} onChange={e => set({ first: e.target.value, last: !form.last || form.last < e.target.value || form.last === form.first ? e.target.value : form.last })}/></label>
      <label>Last day<input required type="date" min={form.first || toDateInput(dayStart())} value={form.last} onChange={e => set({ last: e.target.value })}/></label>
      {form.first && form.first === form.last && <label className="pf-wide whatsapp-tick"><input type="checkbox" checked={form.part} onChange={e => set({ part: e.target.checked })}/>Only some hours of this day</label>}
      {form.part && form.first === form.last && <><label>From<input required type="time" value={form.from} onChange={e => set({ from: e.target.value })}/></label><label>To<input required type="time" value={form.to} onChange={e => set({ to: e.target.value })}/></label></>}
      <label className="pf-wide">Note, seen only by the owner (optional)<input maxLength={300} value={form.note} onChange={e => set({ note: e.target.value })}/></label>
    </div></Sheet>}

    {form?.kind === 'remove' && <Sheet title="Remove this time off?" intro={`${form.person.full_name}, ${offText(form.off)}. These times become free for booking again.`} onClose={() => setForm(null)} busy={busy} error={error} submitLabel="Remove"
      onSubmit={async () => { if (await call('remove_time_off', { p_id: form.off.id })) setForm(null) }}/>}

    {form?.kind === 'booked' && <Sheet title="Time off is saved" intro={`${form.visits.length === 1 ? 'This visit is' : 'These visits are'} still booked with ${form.person.full_name}. Move or cancel ${form.visits.length === 1 ? 'it' : 'them'} in Appointments.`} onClose={() => setForm(null)} onSubmit={() => setForm(null)} submitLabel="Done">
      <ul className="hours-booked">{form.visits.slice(0, 8).map(x => <li key={x.id}><b>{fmtDay(x.start)}, {fmtClock(x.start)}</b> {x.patient}</li>)}{form.visits.length > 8 && <li>and {form.visits.length - 8} more</li>}</ul></Sheet>}
  </>
}
