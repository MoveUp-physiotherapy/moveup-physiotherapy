import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, ExternalLink, Plus } from 'lucide-react'
import { Sheet } from './DeskShell'
import PeriodPicker from './PeriodPicker'
import { ShiftTable } from './TimeClock'
import { supabase } from './lib/supabase'
import { fmtClock, fmtDay, toDateInput, toTimeInput } from './lib/dates'
import { useTableCards } from './lib/useTableCards'
import { daysPresent, hoursText, periodRange, totalMinutes } from './lib/attendance'

const statusText = { requested: 'Planned', confirmed: 'Planned', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show', rescheduled: 'Rescheduled' }
const problemText = { denied: 'the therapist’s phone had location blocked', timeout: 'the phone did not find it in time', unavailable: 'the phone could not find it', unsupported: 'the browser could not give it' }
const isOpen = visit => visit.status === 'requested' || visit.status === 'confirmed'

// The owner's page. Clinic hours and home visits are two separate records, so they are two separate views.
export default function TeamActivity({ view, onView, date, onDate, reloadKey }) {
  useTableCards()
  const [kind, setKind] = useState('day')
  const [data, setData] = useState(null)
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [shown, setShown] = useState(null)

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
    <div className="activity-views" role="group" aria-label="Record"><button type="button" aria-pressed={view === 'clinic'} onClick={() => onView('clinic')}>Clinic hours</button><button type="button" aria-pressed={view === 'home'} onClick={() => onView('home')}>Home visits</button></div>
    <PeriodPicker kind={kind} date={date} onChange={(k, d) => { setNotice(''); setKind(k); onDate(d) }}/>
    {notice && <div className={good ? 'admin-notice ok' : 'admin-notice'} role="status">{good ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}{notice.replace(/^✓ /, '')}</div>}
    {data?.evidence_overdue > 0 && <div className="admin-notice" role="alert"><AlertCircle size={16}/>{data.evidence_overdue} old check-in {data.evidence_overdue === 1 ? 'photo is' : 'photos are'} past the deletion date and still stored. They are hidden, but the automatic deletion needs attention.</div>}
    {!data ? !notice && <div className="desk-empty">Loading…</div>

    : view === 'clinic' ? data.clinical_therapists.length ? data.clinical_therapists.map(person => {
      const shifts = data.attendance.filter(x => x.user_id === person.id)
      return <section key={person.id} className="activity-person">
        <div className="team-head"><div><h2>{person.full_name}</h2><p>{shifts.length ? `${hoursText(totalMinutes(shifts))} in ${daysPresent(shifts)} ${daysPresent(shifts) === 1 ? 'day' : 'days'}` : 'No clinic hours in this period'}</p></div>
          <button type="button" className="admin-mini" onClick={() => openForm(person)}><Plus size={16}/> Add hours</button></div>
        {shifts.length > 0 && <ShiftTable shifts={shifts} onEdit={shift => openForm(person, shift)}/>}
      </section> }) : <div className="desk-empty">Nobody has the clinical therapist role yet. You can give it in Team and roles.</div>

    : visits.length ? <>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Therapist</th><th>Visits</th><th>Checked in</th><th>Completed</th><th>Still open</th></tr></thead><tbody>
        {therapists.map(x => <tr key={x.id || 'none'}><td><strong>{x.name}</strong></td><td>{x.planned}</td><td>{x.checked}</td><td>{x.done}</td><td>{x.pending}</td></tr>)}</tbody></table></div>
      <h2 className="rep-h">Visits</h2>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Planned</th><th>Patient</th><th>Therapist</th><th>Checked in</th><th>Completed</th><th>Action</th></tr></thead><tbody>
        {visits.map(x => <tr key={x.id}><td>{fmtClock(x.scheduled_start)}<small>{fmtDay(x.scheduled_start)}</small></td><td><strong>{x.patient_name}</strong></td><td>{x.therapist_name || '—'}</td>
          <td>{x.check_in ? <>{fmtClock(x.check_in.checked_in_at)}<small className={x.check_in.gps_captured ? '' : 'due'}>{x.check_in.gps_captured ? 'GPS location captured' : 'No GPS location'}</small></> : x.status === 'completed' ? <span className="admin-status s-new">No check-in</span> : '—'}</td>
          <td>{x.completed_at && x.status === 'completed' ? <>{fmtClock(x.completed_at)}<small>{fmtDay(x.completed_at)}</small></> : <span className={`admin-status ${x.status}`}>{statusText[x.status]}</span>}</td>
          <td>{x.check_in && <button type="button" className="admin-mini" onClick={() => setShown(x)}>View check-in</button>}</td></tr>)}</tbody></table></div>
    </> : <div className="desk-empty">No home visits in this period.</div>}

    {form && <Sheet title={form.id ? 'Correct hours' : 'Add hours'} intro={`${form.name}. The old times and your reason are kept in the record.`} onClose={() => setForm(null)} onSubmit={save} busy={busy} error={error} submitLabel="Save hours"><div className="pf-grid">
      <label className="pf-wide">Date<input type="date" required max={toDateInput(new Date())} value={form.date} onChange={e => set('date', e.target.value)}/></label>
      <label>Time In<input type="time" required value={form.from} onChange={e => set('from', e.target.value)}/></label>
      <label>Time Out<input type="time" required value={form.to} onChange={e => set('to', e.target.value)}/></label>
      <label className="pf-wide">Reason<input required minLength={3} maxLength={300} value={form.reason} onChange={e => set('reason', e.target.value)} placeholder="For example: forgot to press Time Out"/></label>
    </div></Sheet>}
    {shown && <CheckInView visit={shown} onClose={() => setShown(null)}/>}
  </div>
}

function CheckInView({ visit, onClose }) {
  const c = visit.check_in
  const [photo, setPhoto] = useState({ url: '', error: '' })
  useEffect(() => {
    if (!c.photo_path) return
    let alive = true
    // The link works for one minute only and cannot be shared later.
    supabase.storage.from('visit-check-ins').createSignedUrl(c.photo_path, 60).then(({ data, error }) => { if (alive) setPhoto(error ? { url: '', error: 'The photo could not be opened.' } : { url: data.signedUrl, error: '' }) })
    return () => { alive = false }
  }, [c.photo_path])
  return <div className="pf-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div className="pf-modal" role="dialog" aria-modal="true" aria-labelledby="view-check-in">
    <h2 id="view-check-in">Check-in at {visit.patient_name}’s home</h2>
    <p className="pf-sub">{c.therapist_name}, {fmtDay(c.checked_in_at)} at {fmtClock(c.checked_in_at)}. Planned for {fmtClock(visit.scheduled_start)}.</p>
    {c.expired ? <p>The photo and exact location have passed their storage time and are no longer available. The visit and the check-in time are kept.</p> : <>
      <div className="check-in-view">{photo.url ? <img src={photo.url} alt={`Photo taken by ${c.therapist_name} at check-in`}/> : <div className="check-in-problem"><p>{photo.error || 'Opening the photo…'}</p></div>}</div>
      <div className={`check-in-place is-${c.gps_captured ? 'ok' : 'problem'}`}><span>{c.gps_captured ? `GPS location, within about ${Math.max(1, Math.round(c.accuracy_m ?? 0))} m. Compare it with the patient’s address on the map.` : `No GPS location: ${problemText[c.location_problem]}. This visit is not GPS-verified.`}</span>
        {c.gps_captured && <a className="admin-mini" href={`https://www.google.com/maps/search/?api=1&query=${c.latitude},${c.longitude}`} target="_blank" rel="noreferrer"><ExternalLink size={16}/> Open map</a>}</div>
      <p className="check-in-note">The photo and location are deleted automatically on {fmtDay(c.expires_at)}.</p></>}
    <div className="pf-actions"><button type="button" className="admin-primary" onClick={onClose}>Close</button></div>
  </div></div>
}
