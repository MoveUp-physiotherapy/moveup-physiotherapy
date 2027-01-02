import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { clock } from './lib/hours'
import { fmtClock, fmtDay } from './lib/dates'
import './hours.css'

// Under the therapist in a booking form: the free times of that day, and a warning when the chosen time is outside the hours.
// It never stops a booking. Nothing is shown for a therapist without working hours.
export default function FreeTimes({ role, date, time, minutes, type, therapists, therapistId, ignore = null, onTime, onTherapist, onWait }) {
  const [days, setDays] = useState([])
  useEffect(() => {
    let old = false
    setDays([])
    if (!date) return
    supabase.rpc('free_times', { p_role: role, p_day: date, p_minutes: Number(minutes), p_visit_type: type, p_ignore: ignore }).then(({ data }) => { if (!old) setDays(data || []) })
    return () => { old = true }
  }, [role, date, minutes, type, ignore])
  const day = days.find(x => x.id === therapistId), name = therapists.find(x => x.id === therapistId)?.full_name
  const start = time && new Date(`${date}T${time}`), end = start && new Date(+start + Number(minutes) * 60000)
  const inside = start && day?.open.some(x => new Date(x.from) <= start && new Date(x.to) >= end)
  const others = time && !day?.times.includes(time) && (!inside || !day) ? therapists.filter(x => x.id !== therapistId && days.find(d => d.id === x.id)?.times.includes(time)) : []
  const problem = !day || day.state === 'unset' ? '' : day.state === 'off' ? `${name} is off on ${fmtDay(`${date}T00:00`)}.` : day.state === 'closed' ? `${name} does not work on this weekday.`
    : start && !inside ? `This is outside the working time of ${name}: ${day.open.map(x => `${fmtClock(x.from)} to ${fmtClock(x.to)}`).join(', ')}.` : ''
  if (!problem && !others.length && !(day?.state === 'open') && !onWait) return null
  return <div className="pf-wide free-times">
    {problem && <p className="free-warning" role="status">{problem} You can still book it.</p>}
    {day?.state === 'open' && (day.times.length ? <div role="group" aria-label="Free times"><span>Free times</span>{day.times.map(x => <button key={x} type="button" aria-pressed={x === time} onClick={() => onTime(x)}>{clock(x)}</button>)}</div> : <p>{name} has no free time left on this day.</p>)}
    {others.length > 0 && <div role="group" aria-label="Free at this time"><span>Free at {clock(time)}</span>{others.map(x => <button key={x.id} type="button" onClick={() => onTherapist(x.id)}>{x.full_name}</button>)}</div>}
    {onWait && <button type="button" className="linklike" onClick={onWait}>No time suits the patient? Add to the waiting list</button>}
  </div>
}
