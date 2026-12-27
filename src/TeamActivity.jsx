import Pager from './Pager'
import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, ExternalLink, House, Plus } from 'lucide-react'
import { Sheet } from './DeskShell'
import PeriodPicker from './PeriodPicker'
import { ShiftTable } from './MyAttendance'
import { supabase } from './lib/supabase'
import { fmtClock, fmtDay, toDateInput, toTimeInput } from './lib/dates'
import { useTableCards } from './lib/useTableCards'
import { daysPresent, hoursText, minutesBetween, periodRange, totalMinutes } from './lib/attendance'

const statusText = { requested: 'Planned', confirmed: 'Planned', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show', rescheduled: 'Rescheduled' }
const problemText = { denied: 'the therapist’s phone had location blocked', timeout: 'the phone did not find it in time', unavailable: 'the phone could not find it', unsupported: 'the browser could not give it' }
const distance = metres => metres < 1000 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : `${(metres / 1000).toFixed(1)} km`
const isOpen = visit => visit.status === 'requested' || visit.status === 'confirmed'

// The owner's page. Working hours and home visits are two separate records, so they are two separate views.
export default function TeamActivity({ view, onView, date, onDate, reloadKey }) {
  useTableCards()
  const [kind, setKind] = useState('day')
  const [data, setData] = useState(null)
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [shown, setShown] = useState(null)
  const [shownShift, setShownShift] = useState(null)

  const load = useCallback(async () => {
    const [from, to] = periodRange(kind, date)
    const { data: result, error: failed } = await supabase.rpc('team_activity', { p_from: from.toISOString(), p_to: to.toISOString() })
    if (failed) { setData(null); setNotice(`Could not load: ${failed.message}`) } else setData(result)
  }, [kind, date])
  useEffect(() => { load() }, [load, reloadKey])

  const openForm = (person, shift) => {
    setError(''); setNotice('')
    setForm({ id: shift?.id || null, user_id: person.id, name: person.full_name, date: toDateInput(shift ? new Date(shift.time_in) : date), from: shift ? toTimeInput(new Date(shift.time_in)) : '', to: shift?.time_out ? toTimeInput(new Date(shift.time_out)) : '', reason: '' })
  }
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  async function save() {
    setBusy(true); setError('')
    const { error: failed } = await supabase.rpc('save_attendance', { p_id: form.id, p_user_id: form.user_id, p_time_in: new Date(`${form.date}T${form.from}`).toISOString(), p_time_out: new Date(`${form.date}T${form.to}`).toISOString(), p_reason: form.reason })
    setBusy(false)
    if (failed) { setError(failed.message); return }
    setForm(null); await load(); setNotice(`✓ Hours of ${form.name} saved.`)
  }

  const good = notice.startsWith('✓')
  const visits = data?.home_visits || []
  const therapists = [...visits.reduce((map, x) => {
    if (x.status === 'cancelled') return map
    const row = map.get(x.therapist_id) || { id: x.therapist_id, name: x.therapist_name || 'No therapist', planned: 0, checked: 0, done: 0, pending: 0 }
    row.planned++; if (x.check_in) row.checked++; if (x.status === 'completed') row.done++; if (isOpen(x)) row.pending++
    return map.set(x.therapist_id, row)
  }, new Map()).values()].sort((a, b) => a.name.localeCompare(b.name))

  return <div className="activity">
    <div className="activity-views" role="group" aria-label="Record"><button type="button" aria-pressed={view === 'clinic'} onClick={() => onView('clinic')}>Working hours</button><button type="button" aria-pressed={view === 'home'} onClick={() => onView('home')}>Home visits</button></div>
    <PeriodPicker kind={kind} date={date} onChange={(k, d) => { setNotice(''); setKind(k); onDate(d) }}/>
    {notice && <div className={good ? 'admin-notice ok' : 'admin-notice'} role="status">{good ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}{notice.replace(/^✓ /, '')}</div>}
    {data?.evidence_overdue > 0 && <div className="admin-notice" role="alert"><AlertCircle size={16}/>{data.evidence_overdue} old {data.evidence_overdue === 1 ? 'record of a photo or location is' : 'records of photos and locations are'} past the deletion date and still stored. They are hidden, but the automatic deletion needs attention.</div>}
    {!data ? !notice && <div className="desk-empty">Loading…</div>

    : view === 'clinic' ? data.people.length ? data.people.map(person => {
      const shifts = data.attendance.filter(x => x.user_id === person.id)
      return <section key={person.id} className="activity-person">
        <div className="team-head"><div><h2>{person.full_name}</h2><p>{shifts.length ? `${hoursText(totalMinutes(shifts))} in ${daysPresent(shifts)} ${daysPresent(shifts) === 1 ? 'day' : 'days'}` : 'No working hours in this period'}</p></div>
          <button type="button" className="admin-mini" onClick={() => openForm(person)}><Plus size={16}/> Add hours</button></div>
        {shifts.length > 0 && <ShiftTable shifts={shifts} onEdit={shift => openForm(person, shift)} onView={shift => setShownShift({ ...shift, name: person.full_name })}/>}
      </section> }) : <div className="desk-empty">Nobody has a therapist role yet. You can give it in Team and roles.</div>

    : visits.length ? <>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Therapist</th><th>Visits</th><th>Checked in</th><th>Completed</th><th>Still open</th></tr></thead><tbody>
        {therapists.map(x => <tr key={x.id || 'none'}><td><strong>{x.name}</strong></td><td>{x.planned}</td><td>{x.checked}</td><td>{x.done}</td><td>{x.pending}</td></tr>)}</tbody></table></div>
      <h2 className="rep-h">Visits</h2>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Planned</th><th>Patient</th><th>Therapist</th><th>Checked in</th><th>Checked out</th><th>Completed</th><th>Action</th></tr></thead><tbody>
        {visits.map(x => <tr key={x.id}><td>{fmtClock(x.scheduled_start)}<small>{fmtDay(x.scheduled_start)}</small></td><td><strong>{x.patient_name}</strong></td><td>{x.therapist_name || '—'}</td>
          <td>{x.check_in ? <>{fmtClock(x.check_in.checked_in_at)}<small className={x.check_in.gps_captured && !x.check_in.far_from_home ? '' : 'due'}>{x.check_in.far_from_home ? `${distance(x.check_in.metres_from_home)} from the saved home` : x.check_in.gps_captured ? 'Location saved' : 'No location'}</small></> : x.status === 'completed' ? <span className="admin-status s-new">No check-in</span> : '—'}</td>
          <td>{x.check_in?.check_out ? <>{fmtClock(x.check_in.check_out.marked_at)}<small>{minutesBetween(x.check_in.checked_in_at, x.check_in.check_out.marked_at)} min there</small></> : '—'}</td>
          <td>{x.completed_at && x.status === 'completed' ? <>{fmtClock(x.completed_at)}<small>{fmtDay(x.completed_at)}</small></> : <span className={`admin-status ${x.status}`}>{statusText[x.status]}</span>}</td>
          <td>{x.check_in && <button type="button" className="admin-mini" onClick={() => setShown(x)}>View check-in</button>}</td></tr>)}</tbody></table></div><Pager count={visits.length} reset={String(+date)}/>
    </> : <div className="desk-empty">No home visits in this period.</div>}

    {form && <Sheet title={form.id ? 'Correct hours' : 'Add hours'} intro={`${form.name}. The old times and your reason are kept in the record.`} onClose={() => setForm(null)} onSubmit={save} busy={busy} error={error} submitLabel="Save hours"><div className="pf-grid">
      <label className="pf-wide">Date<input type="date" required max={toDateInput(new Date())} value={form.date} onChange={e => set('date', e.target.value)}/></label>
      <label>Time In<input type="time" required value={form.from} onChange={e => set('from', e.target.value)}/></label>
      <label>Time Out<input type="time" required value={form.to} onChange={e => set('to', e.target.value)}/></label>
      <label className="pf-wide">Reason<input required minLength={3} maxLength={300} value={form.reason} onChange={e => set('reason', e.target.value)} placeholder="For example: forgot to press Time Out"/></label>
    </div></Sheet>}
    {shown && <CheckInView visit={shown} onClose={() => setShown(null)} onSaveHome={async () => {
      const { error: failed } = await supabase.rpc('save_patient_home', { p_check_in_id: shown.check_in.id })
      if (failed) return failed.message
      const { patient_name: patient } = shown
      setShown(null); await load(); setNotice(`✓ Home of ${patient} saved. Later check-ins are compared with it.`)
    }}/>}
    {shownShift && <ShiftView shift={shownShift} onClose={() => setShownShift(null)}/>}
  </div>
}

// A photo from the private store. The link works for one minute only and cannot be shared later.
function PrivatePhoto({ path, alt }) {
  const [photo, setPhoto] = useState({ url: '', error: '' })
  useEffect(() => {
    let alive = true
    supabase.storage.from('visit-check-ins').createSignedUrl(path, 60).then(({ data, error }) => { if (alive) setPhoto(error ? { url: '', error: 'The photo could not be opened.' } : { url: data.signedUrl, error: '' }) })
    return () => { alive = false }
  }, [path])
  return <div className="check-in-view">{photo.url ? <img src={photo.url} alt={alt}/> : <div className="check-in-problem"><p>{photo.error || 'Opening the photo…'}</p></div>}</div>
}
function Place({ mark, label }) {
  return <div className={`check-in-place is-${mark.gps_captured ? 'ok' : 'problem'}`}><span>{label && <strong>{label}: </strong>}{mark.gps_captured ? `Location within about ${Math.max(1, Math.round(mark.accuracy_m ?? 0))} m.`
    : <>No location, because {problemText[mark.location_problem]}.{mark.location_reason && <> Reason given: “{mark.location_reason}”</>}</>}</span>
    {mark.gps_captured && <a className="admin-mini" href={`https://www.google.com/maps/search/?api=1&query=${mark.latitude},${mark.longitude}`} target="_blank" rel="noreferrer"><ExternalLink size={16}/> Open map</a>}</div>
}
const Expired = () => <p>The photo and exact location have passed their storage time and are no longer available. The times are kept.</p>

function ViewSheet({ title, intro, onClose, children }) {
  return <div className="pf-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div className="pf-modal" role="dialog" aria-modal="true" aria-labelledby="view-proof">
    <h2 id="view-proof">{title}</h2><p className="pf-sub">{intro}</p>
    {children}
    <div className="pf-actions"><button type="button" className="admin-primary" onClick={onClose}>Close</button></div>
  </div></div>
}

function ShiftView({ shift, onClose }) {
  const { in: start, out: end } = shift.marks
  return <ViewSheet title={`Time In of ${shift.name}`} onClose={onClose} intro={`${fmtDay(start.marked_at)}, Time In pressed at ${fmtClock(start.marked_at)}${end ? `, Time Out at ${fmtClock(end.marked_at)}` : ''}.`}>
    {start.expired ? <Expired/> : <><PrivatePhoto path={start.photo_path} alt={`Photo taken by ${shift.name} at Time In`}/>
      <Place mark={start} label="Time In"/>{end && !end.expired && <Place mark={end} label="Time Out"/>}
      <p className="check-in-note">The photo and location are deleted automatically on {fmtDay(start.expires_at)}.</p></>}
  </ViewSheet>
}

function CheckInView({ visit, onClose, onSaveHome }) {
  const c = visit.check_in
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function saveHome() {
    setBusy(true); setError('')
    const failed = await onSaveHome()
    if (failed) { setError(failed); setBusy(false) }
  }
  const compared = c.metres_from_home != null
  return <ViewSheet title={`Check-in at ${visit.patient_name}’s home`} onClose={onClose} intro={`${c.therapist_name}, ${fmtDay(c.checked_in_at)} at ${fmtClock(c.checked_in_at)}. Planned for ${fmtClock(visit.scheduled_start)}.`}>
    {c.expired ? <Expired/> : <><PrivatePhoto path={c.photo_path} alt={`Photo taken by ${c.therapist_name} at check-in`}/>
      <Place mark={c} label={c.check_out && 'Check-in'}/>
      {c.check_out && <Place mark={c.check_out} label={`Check-out at ${fmtClock(c.check_out.marked_at)}`}/>}
      {c.gps_captured && <div className={`check-in-place ${c.far_from_home ? 'is-problem' : compared ? 'is-ok' : ''}`}><span>{c.far_from_home ? `About ${distance(c.metres_from_home)} from the saved home. Ask the therapist, or save this place if the saved one is wrong.`
        : compared ? 'This matches the saved home.' : 'No home is saved for this address yet. If the map shows the right place, save it. Later check-ins are then compared with it.'}</span>
        {(c.far_from_home || !compared) && <button type="button" className="admin-mini" disabled={busy} onClick={saveHome}><House size={16}/> {busy ? 'Saving…' : 'Save as home'}</button>}</div>}
      {error && <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div>}
      <p className="check-in-note">The photo and location are deleted automatically on {fmtDay(c.expires_at)}.</p></>}
  </ViewSheet>
}
