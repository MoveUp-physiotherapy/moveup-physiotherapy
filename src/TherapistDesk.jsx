import { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarDays, Camera, CheckCircle2, ClipboardCheck, Clock, History, LogOut, MapPin, MessageCircle, Pencil, Phone, Sun, Users } from 'lucide-react'
import Pager from './Pager'
import DeskShell, { Sheet } from './DeskShell'
import MyAttendance from './MyAttendance'
import PersonSearch from './PersonSearch'
import ProofSheet from './ProofSheet'
import { AssessmentSheet, mustAssess } from './Assessment'
import { EndNote, endLabels, endStage } from './StopTreatment'
import { NoteIcon, NoteSheet, NotesToFinish, PatientNotesSheet, noteLabel, useNoteStates } from './VisitNote'
import { ReviewDue } from './Courses'
import { MeasureIcon, MeasureSheet } from './Measures'
import TimeClock from './TimeClock'
import TreatmentSheet from './TreatmentSheet'
import { ChevronDown } from 'lucide-react'
import { useLook } from './lib/look'
import { supabase } from './lib/supabase'
import { agreementText, langLabels, savedWaLang, saveWaLang, waLink, waText } from './lib/whatsapp'
import { loadVisits, minutesBetween } from './lib/attendance'
import { problemText } from './lib/bookings'
import { matchesSearch } from './lib/search'
import { calendarPeriods, calendarRange, dayStart, fmtClock, fmtDay } from './lib/dates'

// The two therapist roles share this frame, but each one gets only its own kind of visit from the database.
const words = {
  visiting_therapist: { one: 'home visit', many: 'home visits', done: 'Mark visit completed' },
  clinical_therapist: { one: 'clinic session', many: 'clinic sessions', done: 'Mark session completed' }
}
// Upcoming starts from today, because the days before are in History.
const datesOf = (tab, period) => {
  if (tab !== 'upcoming') return (tab === 'today' ? [0, 1] : [-90, 0]).map(dayStart)
  const [from, to] = calendarRange(period)
  return [new Date(Math.max(from, dayStart())), to]
}
const dateText = ([from, to]) => {
  const last = new Date(to.getFullYear(), to.getMonth(), to.getDate() - 1), day = d => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })
  return +from === +last ? day(from) : `${day(from)} to ${day(last)}`
}
const statusLabels = { requested: 'To be confirmed', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show', rescheduled: 'Rescheduled' }
const isOpen = visit => visit.status === 'requested' || visit.status === 'confirmed'
const mapLink = address => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`

// Written at booking, in the patient's words.
const Complaint = ({ of: x }) => x.problem ? <p>Problem: {problemText(x.problem, x.body_side)}{x.complaint && `. “${x.complaint}”`}</p> : null

export default function TherapistDesk({ access, role, permissions, reloadAccess, onSignOut, onSwitchRole }) {
  const word = words[role]
  const home = role === 'visiting_therapist'
  const [tab, setTab] = useState('today')
  const look = useLook()
  const [opened, setOpened] = useState(null)
  const [period, setPeriod] = useState('week')
  const [rows, setRows] = useState([])
  const [busy, setBusy] = useState(true)
  const [notice, setNotice] = useState('')
  const [closing, setClosing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState(null)
  const [treating, setTreating] = useState(null)
  const [assessing, setAssessing] = useState(null)
  const [reviews, setReviews] = useState({}) // the patients who should be assessed again, with the planned date
  const [states, setStates] = useState({}) // the assessment of each patient
  const [stops, setStops] = useState({}) // my patients who stopped treatment
  const [arriving, setArriving] = useState(null)
  const [leaving, setLeaving] = useState(null)
  const [noting, setNoting] = useState(null) // the id of the visit whose note is open
  const [reading, setReading] = useState(null) // the patient whose notes are open
  const [measuring, setMeasuring] = useState(null) // the patient whose measurements are open
  const [finishing, setFinishing] = useState(false)
  const [clockReload, setClockReload] = useState(0)
  const [search, setSearch] = useState('')
  const [mine, setMine] = useState(null) // my patients, for the search in the page head

  const seesPatients = permissions.has('patients.view')
  const canNote = permissions.has('notes.write')
  const notes = useNoteStates(role, canNote), reloadNotes = notes.reload
  const loadMine = useCallback(async () => {
    const [{ data, error: failed }, stopped] = await Promise.all([supabase.rpc('therapist_patients', { p_role: role }), supabase.rpc('stopped_patients', { p_role: role })])
    if (data) setMine(data)
    else { setMine(old => old || []); setNotice(`Could not load your patients: ${failed.message}`) }
    if (stopped.data) setStops(stopped.data)
  }, [role])

  const lastLoad = useRef(0)
  const canAssess = permissions.has('assessments.write')
  const load = useCallback(async () => {
    const mine = ++lastLoad.current
    if (tab === 'attendance') { setBusy(false); return }
    setBusy(true); reloadNotes()
    if (seesPatients && tab !== 'patients') loadMine() // every reload, so that the search shows the right next visit
    const [{ data, error: failed }, assessed, stopped, due] = await Promise.all([tab === 'patients'
      ? supabase.rpc('therapist_patients', { p_role: role })
      : loadVisits(role, (([from, to]) => ({ p_from: from.toISOString(), p_to: to.toISOString() }))(datesOf(tab, period))),
      supabase.rpc('assessment_states', { p_role: role }), tab === 'patients' && supabase.rpc('stopped_patients', { p_role: role }), canAssess && supabase.rpc('due_reviews', { p_role: role })])
    if (mine !== lastLoad.current) return // another page or period was opened in the meantime
    setBusy(false)
    if (assessed.data) setStates(assessed.data)
    if (due?.data) setReviews(due.data)
    if (stopped?.data) { setStops(stopped.data); data?.sort((a, b) => !!stopped.data[a.id] - !!stopped.data[b.id]) }
    if (tab === 'patients' && data) setMine(data)
    if (failed) { setRows([]); setNotice(`Could not load: ${failed.message}`) } else setRows(tab === 'history' ? data.reverse() : data)
  }, [tab, role, period, seesPatients, loadMine, reloadNotes, canAssess])
  useEffect(() => { load() }, [load])

  async function complete() {
    setSaving(true); setError('')
    const { data, error: failed } = await supabase.rpc('therapist_complete_visit', { p_role: role, p_appointment_id: closing.id })
    setSaving(false)
    if (failed) { setError(failed.message); return }
    const visit = closing
    setClosing(null); await load(); setNotice(`✓ ${visit.patient_name}: ${word.one} completed.`)
    if (visit.phone) {
      const lang = savedWaLang(visit.patient_id)
      setMessage({ visit, number: data.session_number, lang, text: waText('sessionDone', lang, visit.patient_name, visit, access.name, data.session_number) })
    } else if (canNote) setNoting(visit.id)
  }
  async function checkIn(photo, place) {
    const visit = arriving
    const { data: result, error: failed } = await supabase.rpc('therapist_check_in', { p_appointment_id: visit.id, p_photo_path: photo, ...place })
    if (failed) throw new Error(failed.message)
    setArriving(null); await load()
    setNotice(`✓ Checked in at ${visit.patient_name}’s home at ${fmtClock(result.checked_in_at)}.${result.gps_captured ? '' : ' It is marked “No location”.'} Check out when you leave.`)
  }
  async function checkOut(_, place) {
    const visit = leaving
    const { data: result, error: failed } = await supabase.rpc('therapist_check_out', { p_appointment_id: visit.id, ...place })
    if (failed) throw new Error(failed.message)
    setLeaving(null); await load()
    setNotice(`✓ Checked out of ${visit.patient_name}’s home at ${fmtClock(result.checked_out_at)}.`)
    // Leaving usually means that the session is over, so the next step opens by itself.
    if (isOpen(visit) && !mustAssess(states[visit.patient_id]) && permissions.has('visits.complete') && new Date(visit.scheduled_start) <= new Date()) { setError(''); setClosing(visit) }
  }
  // The note comes after the message to the patient.
  const messageDone = () => { if (canNote) setNoting(message.visit.id); setMessage(null) }
  const noteButton = x => canNote && ['requested', 'confirmed', 'completed'].includes(x.status) && new Date(x.scheduled_start) <= new Date() && !mustAssess(states[x.patient_id]) &&
    <button type="button" className="admin-mini" onClick={() => { setNotice(''); setNoting(x.id) }}><NoteIcon size={16}/> {noteLabel(notes.stateOf(x.id))}</button>
  const canLeave = x => home && x.checked_in_at && !x.checked_out_at && ['requested', 'confirmed', 'completed'].includes(x.status) && fmtDay(x.scheduled_start) === fmtDay(new Date())
  const leaveButton = x => canLeave(x) && <button type="button" className="admin-mini primary" onClick={() => { setNotice(''); setLeaving(x) }}><LogOut size={16}/> Check out</button>
  const canClock = permissions.has('attendance.record')
  const mustCheckIn = home && permissions.has('checkin.required')
  const setLang = lang => { saveWaLang(message.visit.patient_id, lang); setMessage(m => ({ ...m, lang, text: waText('sessionDone', lang, m.visit.patient_name, m.visit, access.name, m.number) })) }

  const treatmentButton = (id, name) => permissions.has('treatments.edit') && !mustAssess(states[id]) &&
    <button type="button" className="admin-mini" onClick={() => { setNotice(''); setTreating({ id, name }) }}><Pencil size={16}/> Edit treatment</button>

  const assessButton = (id, name, primary) => canAssess && states[id] && <button type="button" className={primary && mustAssess(states[id]) ? 'admin-mini primary' : 'admin-mini'} onClick={() => { setNotice(''); setAssessing({ id, name }) }}>
    <ClipboardCheck size={16}/> {{ needed: 'Start assessment', draft: 'Continue assessment' }[states[id]] || 'Assessment'}</button>
  const assessNote = id => mustAssess(states[id]) && <p className="assess-first"><ClipboardCheck size={16}/> {canAssess ? 'Assessment comes first' : 'The clinic owner has to assess this patient first'}</p>

  const tabs = [
    { key: 'today', label: 'Today', Icon: Sun }, { key: 'upcoming', label: 'Upcoming', Icon: CalendarDays },
    ...(seesPatients ? [{ key: 'patients', label: 'Patients', Icon: Users }] : []),
    ...(home || canClock ? [{ key: 'attendance', label: 'Attendance', Icon: Clock }] : []),
    { key: 'history', label: 'History', Icon: History }
  ]
  const titles = { today: home ? 'Today’s home visits' : 'Today’s clinic sessions', upcoming: home ? 'Upcoming home visits' : 'Upcoming clinic sessions', patients: 'My patients', attendance: 'My attendance', history: 'Last 90 days' }
  const now = new Date()
  const next = tab === 'today' ? rows.find(x => isOpen(x) && new Date(x.scheduled_end) >= now) : null
  const done = rows.filter(x => x.status === 'completed').length
  // Blue design: the next visit, and every visit that still needs something, stands open. The others are one line until pressed.
  const needsMe = x => tab === 'today' && ((isOpen(x) && new Date(x.scheduled_start) <= now) || canLeave(x))
  const folds = x => look === 'blue' && x !== next && !needsMe(x)
  const shown = rows.filter(x => matchesSearch(search, x.full_name || x.patient_name, x.phone, x.diagnosis, x.problem, x.treatment))
  const people = (mine || []).map(x => ({ key: x.id, name: x.full_name, phone: x.phone, find: [x.diagnosis, x.problem, x.complaint], detail: x.diagnosis || problemText(x.problem, x.body_side),
    ...stops[x.id] ? { where: endLabels[endStage(stops[x.id])], tone: `s-${endStage(stops[x.id])}` } : x.next_visit ? { where: `Next: ${fmtDay(x.next_visit)}`, tone: 's-scheduled' } : { where: 'No visit booked', tone: 's-inactive' },
    onOpen: () => { openTab('patients'); setSearch([x.full_name, x.phone].filter(Boolean).join(' ')); window.scrollTo(0, 0) } }))
  const openTab = key => { if (key === tab) return; setRows([]); setNotice(''); setSearch(''); setTab(key) }

  return <DeskShell access={access} role={role} tabs={tabs} tab={tab} onTab={openTab} title={titles[tab]} notice={notice} busy={busy}
    onRefresh={() => { setNotice(''); reloadAccess(); load(); setClockReload(n => n + 1) }} onSignOut={onSignOut} onSwitchRole={onSwitchRole}
    search={seesPatients && <PersonSearch people={people} value={search} onChange={setSearch} busy={!mine} label="Search my patients" nobody="None of your patients has this name or number."/>}>

    {tab === 'today' && canClock && <TimeClock userId={access.user_id} role={role} reloadKey={clockReload}/>}
    {tab === 'upcoming' && <div className="period-bar"><div className="activity-views" role="group" aria-label="Period">{['week', 'month', 'nextMonth'].map(key => <button key={key} type="button" aria-pressed={period === key} onClick={() => { if (key !== period) { setRows([]); setPeriod(key) } }}>{calendarPeriods[key]}</button>)}</div>
      <p><strong>{dateText(datesOf(tab, period))}</strong>{!busy && ` · ${rows.length} ${rows.length === 1 ? word.one : word.many}`}</p></div>}
    {tab === 'today' && notes.todo.length > 0 && <button type="button" className="vn-todo" onClick={() => setFinishing(true)}><NoteIcon size={19}/> <strong>{notes.todo.length}</strong> {notes.todo.length === 1 ? 'visit note' : 'visit notes'} to finish <span>Open</span></button>}
    {tab === 'today' && rows.length > 0 && <p className="desk-count"><strong>{done} of {rows.length}</strong> completed</p>}

    {tab === 'attendance' ? <MyAttendance userId={access.user_id} role={role} canClock={canClock} reloadKey={clockReload}/> : tab === 'patients' ? <ul className="visit-list">{shown.map(x => <li key={x.id} className="visit-card">
      <div className="visit-card-main"><h2>{x.full_name}</h2>
        <p>{[x.age != null && `${x.age} years`, x.diagnosis].filter(Boolean).join(' · ')}</p>
        <Complaint of={x}/>
        {stops[x.id] ? <EndNote stop={stops[x.id]}/> : assessNote(x.id) || <ReviewDue on={reviews[x.id]}/>}
        {x.course_planned && <p><strong>{x.course_done} of {x.course_planned}</strong> planned sessions done</p>}
        <p>{x.sessions_done} {x.sessions_done === 1 ? 'session' : 'sessions'} with you{x.next_visit ? ` · Next: ${fmtDay(x.next_visit)}, ${fmtClock(x.next_visit)}` : ''}</p></div>
      {(x.phone || canAssess || canNote || permissions.has('treatments.edit')) && <div className="visit-card-actions">
        {x.phone && <a className="admin-mini" href={`tel:${x.phone}`}><Phone size={16}/> Call {x.phone}</a>}
        {assessButton(x.id, x.full_name, true)}{canAssess && !mustAssess(states[x.id]) && <button type="button" className="admin-mini" onClick={() => setMeasuring({ id: x.id, name: x.full_name })}><MeasureIcon size={16}/> Measurements</button>}{canNote && <button type="button" className="admin-mini" onClick={() => setReading({ id: x.id, name: x.full_name })}><NoteIcon size={16}/> Visit notes</button>}{treatmentButton(x.id, x.full_name)}</div>}
    </li>)}</ul>
    : <ul className="visit-list">{shown.map((x, index) => <li key={x.id} className={`visit-card ${x === next ? 'is-next' : ''} ${folds(x) && opened !== x.id ? 'is-brief' : ''}`}>
      {tab !== 'today' && (index === 0 || fmtDay(shown[index - 1].scheduled_start) !== fmtDay(x.scheduled_start)) && <h3 className="visit-day">{fmtDay(x.scheduled_start)}</h3>}
      <div className="visit-card-time"><time dateTime={x.scheduled_start}>{fmtClock(x.scheduled_start)}</time>{x === next ? <em>Next</em> : <span className={`admin-status ${x.status}`}>{statusLabels[x.status]}</span>}</div>
      <div className="visit-card-main"><h2>{x.patient_name}</h2>
        <p>{x.treatment}</p>
        <Complaint of={x}/>
        {x.diagnosis && <p>Diagnosis: {x.diagnosis}</p>}
        {isOpen(x) && (assessNote(x.patient_id) || <ReviewDue on={reviews[x.patient_id]}/>)}
        {x.session_number ? <p>Session {x.session_number}{x.sessions_planned && ` of ${x.sessions_planned}`}</p> : isOpen(x) && x.sessions_planned && <p>{x.sessions_done} of {x.sessions_planned} planned sessions done</p>}
        {x.checked_in_at && <p className={x.gps_captured ? 'visit-arrived' : 'visit-arrived no-gps'}><CheckCircle2 size={16}/> Checked in at {fmtClock(x.checked_in_at)}{!x.gps_captured && ', no location'}</p>}
        {x.checked_in_at && x.checked_out_at && <p className="visit-arrived"><LogOut size={16}/> Left at {fmtClock(x.checked_out_at)}, after {minutesBetween(x.checked_in_at, x.checked_out_at)} min</p>}
        {home && x.visit_address && isOpen(x) && <p className="visit-address"><MapPin size={16}/> {x.visit_address}</p>}</div>
      {!isOpen(x) && (canLeave(x) || noteButton(x)) && <div className="visit-card-actions">{leaveButton(x)}{noteButton(x)}</div>}
      {isOpen(x) && <div className="visit-card-actions">
        {x.phone && <a className="admin-mini" href={`tel:${x.phone}`}><Phone size={16}/> Call</a>}
        {home && x.visit_address && <a className="admin-mini" href={mapLink(x.visit_address)} target="_blank" rel="noreferrer"><MapPin size={16}/> Map</a>}
        {treatmentButton(x.patient_id, x.patient_name)}
        {assessButton(x.patient_id, x.patient_name, !mustCheckIn || x.checked_in_at)}
        {home && !x.checked_in_at && fmtDay(x.scheduled_start) === fmtDay(now) && <button type="button" className="admin-mini primary" onClick={() => { setNotice(''); setArriving(x) }}><Camera size={16}/> Check in</button>}
        {leaveButton(x)}
        {noteButton(x)}
        {permissions.has('visits.complete') && !mustAssess(states[x.patient_id]) && new Date(x.scheduled_start) <= now && (!mustCheckIn || x.checked_in_at) && <button type="button" className="admin-mini primary" onClick={() => { setError(''); setClosing(x) }}><CheckCircle2 size={16}/> {word.done}</button>}
      </div>}
      {folds(x) && <button type="button" className="visit-fold" aria-expanded={opened === x.id} aria-label={`Details of ${x.patient_name}, ${fmtClock(x.scheduled_start)}`} onClick={() => setOpened(opened === x.id ? null : x.id)}><ChevronDown size={20}/></button>}
    </li>)}</ul>}

    {tab !== 'attendance' && tab !== 'today' && shown.length > 0 && <Pager count={shown.length} reset={`${tab} ${period} ${search}`}/>}

    {tab !== 'attendance' && !shown.length && <div className="desk-empty">{busy ? 'Loading…' : rows.length ? 'Nobody in this list matches the search.' : tab === 'patients' ? 'No patients are assigned to you yet.' : tab === 'history' ? `No ${word.many} in the last 90 days.` : `No ${word.many} ${tab === 'today' ? 'for you today' : 'planned in these dates'}.`}</div>}

    {assessing && <AssessmentSheet role={role} patientId={assessing.id} patientName={assessing.name} onClose={() => setAssessing(null)} onChanged={load}
      onTreat={permissions.has('treatments.edit') ? () => { setTreating(assessing); setAssessing(null) } : undefined}/>}
    {treating && <TreatmentSheet role={role} patientId={treating.id} patientName={treating.name} onClose={() => setTreating(null)}
      onSaved={async text => { setTreating(null); await load(); setNotice(text) }}/>}
    {arriving && <ProofSheet title={`Check in: ${arriving.patient_name}`} intro={`${fmtClock(arriving.scheduled_start)} visit. Photograph the entrance or yourself, not the patient.`}
      camera="environment" cameraAdvice="If it still does not open, call the clinic. The owner can complete this visit." folder={arriving.id} sendLabel="Send check-in" onSend={checkIn} onClose={() => setArriving(null)}/>}
    {leaving && <ProofSheet title={`Check out: ${leaving.patient_name}`} intro="Press it when you leave the home. No photo is needed. Only the time and location are saved." sendLabel="Send check-out" onSend={checkOut} onClose={() => setLeaving(null)}/>}
    {measuring && <MeasureSheet role={role} patientId={measuring.id} patientName={measuring.name} onClose={() => setMeasuring(null)}/>}
    {finishing && <NotesToFinish todo={notes.todo} onOpen={setNoting} onClose={() => setFinishing(false)}/>}
    {reading && <PatientNotesSheet role={role} patientId={reading.id} patientName={reading.name} reloadKey={notes.todo} onOpen={setNoting} onClose={() => setReading(null)}/>}
    {noting && <NoteSheet key={noting} role={role} id={noting} canMeasure={canAssess} onClose={() => setNoting(null)} onChanged={reloadNotes}/>}
    {closing && <Sheet title={`${word.done}?`} intro={`${closing.patient_name} · ${fmtDay(closing.scheduled_start)}, ${fmtClock(closing.scheduled_start)}. The session is added to the patient’s record.`} onClose={() => setClosing(null)} onSubmit={complete} busy={saving} error={error} submitLabel="Yes, completed"/>}

    {message && <div className="pf-backdrop"><div className="pf-modal" role="dialog" aria-label="WhatsApp message">
      <h2>Tell {message.visit.patient_name} on WhatsApp</h2><p className="pf-sub">WhatsApp opens with this message. You press Send there. {agreementText(message.visit.whatsapp_agreed)}</p>
      <div className="pf-grid"><label className="pf-wide">Language<select value={message.lang} onChange={e => setLang(e.target.value)}>{Object.entries(langLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="pf-wide">Message<textarea rows={8} value={message.text} onChange={e => setMessage(m => ({ ...m, text: e.target.value }))}/></label></div>
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={messageDone}>Skip</button><a className="admin-primary pf-link" href={waLink(message.visit.phone, message.text)} target="_blank" rel="noreferrer" onClick={messageDone}><MessageCircle size={17}/>&nbsp;Open WhatsApp</a></div>
    </div></div>}
  </DeskShell>
}
