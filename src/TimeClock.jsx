import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, LogIn, LogOut } from 'lucide-react'
import PeriodPicker from './PeriodPicker'
import { supabase } from './lib/supabase'
import { fmtClock, fmtDay } from './lib/dates'
import { useTableCards } from './lib/useTableCards'
import { daysPresent, hoursText, periodRange, shiftMinutes, totalMinutes } from './lib/attendance'

// A clinical therapist's own hours at the clinic. The database takes the time, so the phone's clock does not matter.
// `brief` shows only the button, for the Today screen.
export default function TimeClock({ reloadKey, brief }) {
  const [kind, setKind] = useState('week')
  const [date, setDate] = useState(() => new Date())
  const [recent, setRecent] = useState(null)
  const [shifts, setShifts] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => new Date())

  const load = useCallback(async () => {
    const fetchShifts = (from, to) => supabase.rpc('my_attendance', { p_from: from.toISOString(), p_to: to.toISOString() })
    const today = new Date(), [from, to] = periodRange(kind, date)
    const [latest, period] = await Promise.all([fetchShifts(new Date(+today - 7 * 864e5), new Date(+today + 864e5)), fetchShifts(from, to)])
    const failed = latest.error || period.error
    setError(failed ? `Could not load your hours: ${failed.message}` : '')
    if (!failed) { setRecent(latest.data); setShifts(period.data) }
  }, [kind, date])
  useEffect(() => { load() }, [load, reloadKey])
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(timer) }, [])

  async function press(name) {
    setBusy(true); setError('')
    const { error: failed } = await supabase.rpc(name)
    await load(); setNow(new Date()); setBusy(false)
    if (failed) setError(failed.message)
  }

  const open = recent?.find(x => x.state === 'open')
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const today = (recent || []).filter(x => new Date(x.time_in) >= dayStart && x.state === 'closed')
  const missed = recent?.find(x => x.state === 'missed')
  return <>
    <section className={open ? 'clock is-in' : 'clock'} aria-label="Clinic attendance">
      <div role="status"><strong>{!recent ? 'Loading…' : open ? `At the clinic since ${fmtClock(open.time_in)}` : today.length ? `Worked ${hoursText(totalMinutes(today))} today` : 'You are not timed in'}</strong>
        <p>{open ? `${hoursText(Math.max(0, Math.floor((now - new Date(open.time_in)) / 60000)))} so far. Press Time Out when you leave.` : 'Press Time In when you reach the clinic.'}</p></div>
      <button type="button" className="admin-primary" disabled={busy || !recent} onClick={() => press(open ? 'attendance_time_out' : 'attendance_time_in')}>{open ? <LogOut size={20}/> : <LogIn size={20}/>} {busy ? 'Saving…' : open ? 'Time Out' : 'Time In'}</button>
    </section>
    {error && <div className="admin-notice" role="alert"><AlertCircle size={16}/>{error}</div>}
    {missed && <div className="admin-notice"><AlertCircle size={16}/>Time Out was not pressed on {fmtDay(missed.time_in)}. Tell the clinic owner when you left, so that the hours can be added.</div>}

    {!brief && <><PeriodPicker kind={kind} date={date} onChange={(k, d) => { setKind(k); setDate(d) }}/>
    <p className="desk-count"><strong>{hoursText(totalMinutes(shifts))}</strong> in {daysPresent(shifts)} {daysPresent(shifts) === 1 ? 'day' : 'days'}</p>
    {shifts.length ? <ShiftTable shifts={shifts}/> : <div className="desk-empty">No clinic hours in this period.</div>}</>}
  </>
}

export function ShiftTable({ shifts, onEdit }) {
  useTableCards()
  return <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Date</th><th>Time In</th><th>Time Out</th><th>Hours</th>{onEdit && <th>Action</th>}</tr></thead><tbody>
    {shifts.map(x => <tr key={x.id}><td><strong>{fmtDay(x.time_in)}</strong></td><td>{fmtClock(x.time_in)}</td>
      <td>{x.time_out ? fmtClock(x.time_out) : <span className={`admin-status ${x.state === 'open' ? 's-active' : 's-new'}`}>{x.state === 'open' ? 'At the clinic' : 'Not pressed'}</span>}</td>
      <td>{x.state === 'closed' ? hoursText(shiftMinutes(x)) : '—'}{x.corrected && <small>Entered by owner: {x.correction_reason}</small>}</td>
      {onEdit && <td>{x.state !== 'open' && <button type="button" className="admin-mini" onClick={() => onEdit(x)}>Correct</button>}</td>}</tr>)}
  </tbody></table></div>
}
