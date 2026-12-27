import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Camera } from 'lucide-react'
import PeriodPicker from './PeriodPicker'
import TimeClock from './TimeClock'
import { supabase } from './lib/supabase'
import { fmtClock, fmtDay } from './lib/dates'
import Pager from './Pager'
import { useTableCards } from './lib/useTableCards'
import { daysPresent, hoursText, loadVisits, minutesBetween, periodRange, shiftMinutes, totalMinutes } from './lib/attendance'

const gpsText = captured => captured != null && <small className={captured ? '' : 'due'}>{captured ? 'Location saved' : 'No location'}</small>

// The therapist's own page: working hours, and for home visits also their own check-ins.
export default function MyAttendance({ userId, role, canClock, reloadKey }) {
  useTableCards()
  const home = role === 'visiting_therapist'
  const [kind, setKind] = useState('week')
  const [date, setDate] = useState(() => new Date())
  const [shifts, setShifts] = useState(null)
  const [visits, setVisits] = useState([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const [from, to] = periodRange(kind, date), period = { p_from: from.toISOString(), p_to: to.toISOString() }
    const none = { data: [], error: null }
    const [hours, own] = await Promise.all([canClock ? supabase.rpc('my_attendance', period) : none, home ? loadVisits(role, period) : none])
    const failed = hours.error || own.error
    setError(failed ? `Could not load your attendance: ${failed.message}` : '')
    if (failed) return
    setShifts(hours.data)
    // Visits that are still to come have nothing to show here.
    setVisits(own.data.filter(x => x.checked_in_at || (new Date(x.scheduled_start) <= new Date() && !['cancelled', 'rescheduled', 'no_show'].includes(x.status))).reverse())
  }, [kind, date, canClock, home, role])
  useEffect(() => { load() }, [load, reloadKey])

  const days = daysPresent(shifts || [])
  return <>
    {canClock && <TimeClock userId={userId} role={role} reloadKey={reloadKey} onChange={load}/>}
    <PeriodPicker kind={kind} date={date} onChange={(k, d) => { setKind(k); setDate(d) }}/>
    {error && <div className="admin-notice" role="alert"><AlertCircle size={16}/>{error}</div>}
    {!shifts ? !error && <div className="desk-empty">Loading…</div> : <>
      {canClock && <><h2 className="rep-h">Working hours</h2>
        <p className="desk-count"><strong>{hoursText(totalMinutes(shifts))}</strong> in {days} {days === 1 ? 'day' : 'days'}</p>
        {shifts.length ? <ShiftTable shifts={shifts}/> : <div className="desk-empty">No working hours in this period.</div>}</>}
      {home && <><h2 className="rep-h">Home check-ins</h2>
        <p className="desk-count"><strong>{visits.filter(x => x.checked_in_at).length} of {visits.length}</strong> home visits checked in</p>
        {visits.length ? <><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Visit</th><th>Patient</th><th>Checked in</th><th>Checked out</th></tr></thead><tbody>
          {visits.map(x => <tr key={x.id}><td><strong>{fmtDay(x.scheduled_start)}</strong><small>Planned {fmtClock(x.scheduled_start)}</small></td><td>{x.patient_name}</td>
            <td>{x.checked_in_at ? <>{fmtClock(x.checked_in_at)}{gpsText(x.gps_captured)}</> : <span className="admin-status s-new">Not checked in</span>}</td>
            <td>{x.checked_in_at && x.checked_out_at ? <>{fmtClock(x.checked_out_at)}<small>{minutesBetween(x.checked_in_at, x.checked_out_at)} min there</small></> : '—'}</td></tr>)}</tbody></table></div><Pager count={visits.length} reset={`${kind} ${+date}`}/></> : <div className="desk-empty">No home visits in this period.</div>}</>}
    </>}
  </>
}

export function ShiftTable({ shifts, onEdit, onView }) {
  useTableCards()
  return <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Date</th><th>Time In</th><th>Time Out</th><th>Hours</th>{onEdit && <th>Action</th>}</tr></thead><tbody>
    {shifts.map(x => <tr key={x.id}><td><strong>{fmtDay(x.time_in)}</strong><small>{x.role === 'visiting_therapist' ? 'Home visits' : 'Clinic'}</small></td>
      <td>{fmtClock(x.time_in)}{gpsText(x.in_gps)}</td>
      <td>{x.time_out ? <>{fmtClock(x.time_out)}{gpsText(x.out_gps)}</> : <span className={`admin-status ${x.state === 'open' ? 's-active' : 's-new'}`}>{x.state === 'open' ? 'On duty' : 'Not pressed'}</span>}</td>
      <td>{x.state === 'closed' ? hoursText(shiftMinutes(x)) : '—'}{x.corrected && <small>Entered by owner: {x.correction_reason}</small>}</td>
      {onEdit && <td>{x.marks?.in && <button type="button" className="admin-mini" onClick={() => onView(x)}><Camera size={16}/> Photo and location</button>} {x.state !== 'open' && <button type="button" className="admin-mini" onClick={() => onEdit(x)}>Correct</button>}</td>}</tr>)}
  </tbody></table></div>
}
