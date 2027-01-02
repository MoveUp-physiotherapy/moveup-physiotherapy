import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ClipboardList, Plus, Users } from 'lucide-react'
import DayBoard, { ViewSwitch, WeekBoard, addDays, sameDay, shownVisit, startOfDay, weekStart } from './DayBoard'
import RowMenu from './RowMenu'
import Pager from './Pager'
import SidePanel from './SidePanel'
import DeskShell, { Sheet } from './DeskShell'
import PersonSearch from './PersonSearch'
import PatientSearchSelect from './PatientSearchSelect'
import StopTreatment, { EndMark, StoppedNote, endActions, endLabels, endStage } from './StopTreatment'
import BookingForm from './BookingForm'
import BookingList from './BookingList'
import FreeTimes from './FreeTimes'
import WaitingList, { WaitingForm, useWaiting } from './WaitingList'
import { useTeamHours, waitingHint } from './lib/hours'
import { callText, isDue, problemText } from './lib/bookings'
import { methodLabels, money, patientNo, referralChoices, referralName, referralText } from './lib/billing'
import { treatmentsFor } from './lib/treatments'
import { useLook } from './lib/look'
import { supabase } from './lib/supabase'
import { phoneProblem, typePhone } from './lib/phone'
import { matchesSearch } from './lib/search'
import { CLINIC_ADDRESS, visitTypeLabels } from './lib/roles'
import { calendarPeriods, calendarRange, durationOptions, fmtClock, fmtDay, toDateInput, toTimeInput } from './lib/dates'

const statusLabels = { requested: 'Requested', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show', rescheduled: 'Rescheduled' }
const isOpen = visit => visit.status === 'requested' || visit.status === 'confirmed'
const nothing = { clinic_session_fee: null, appointments: [], patients: [], therapists: [], bookings: [] }
const patientFields = ['full_name', 'phone', 'address', 'date_of_birth', 'referral_source', 'referral_source_other', 'referring_doctor', 'default_session_fee', 'whatsapp_consent']

export default function ReceptionDesk({ access, role, permissions, reloadAccess, onSignOut, onSwitchRole }) {
  const can = name => permissions.has(name)
  const look = useLook()
  const [tab, setTab] = useState('appointments')
  const [range, setRange] = useState('today')
  const [view, setView] = useState('day')
  const [day, setDay] = useState(() => startOfDay(new Date()))
  const [picked, setPicked] = useState(null)
  const monday = view !== 'list' ? +weekStart(day) : 0
  const [therapist, setTherapist] = useState('')
  const [search, setSearch] = useState('')
  const [data, setData] = useState(nothing)
  const [busy, setBusy] = useState(true)
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState(null) // { kind: 'visit' | 'patient' | 'close' | 'payment', ...fields }
  const [stops, setStops] = useState({}) // the patients who stopped treatment, by id
  const [stopping, setStopping] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const lastLoad = useRef(0)
  const load = useCallback(async () => {
    const mine = ++lastLoad.current
    setBusy(true)
    // Day and week both load the whole week. The day view shows the number of visits on each day.
    const [from, to] = monday ? [new Date(monday), addDays(new Date(monday), 7)] : calendarRange(range)
    const [{ data: next, error: failed }, stopped] = await Promise.all([supabase.rpc('reception_data', { p_from: from.toISOString(), p_to: to.toISOString() }), supabase.rpc('stopped_patients', { p_role: 'receptionist' })])
    if (mine !== lastLoad.current) return // another week was asked for in the meantime
    setBusy(false)
    if (failed) setNotice(`Could not load: ${failed.message}`)
    else setData(next)
    if (stopped.data) setStops(stopped.data)
  }, [range, monday])
  useEffect(() => { load() }, [load])

  const [team] = useTeamHours('receptionist', monday ? new Date(monday) : day, addDays(monday ? new Date(monday) : day, 6), data)
  const [waiting] = useWaiting('receptionist', can('appointments.create'), data)

  async function run(name, args, done) {
    setSaving(true); setError(''); setNotice('')
    const { error: failed } = await supabase.rpc(name, args)
    setSaving(false)
    if (failed) { form ? setError(failed.message) : setNotice(failed.message); return }
    setForm(null); await load(); setNotice(`✓ ${done}`)
    return true
  }

  const open = next => { setError(''); setForm(next) }
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  const therapistsFor = type => data.therapists.filter(x => x.visit_types.includes(type))
  const patientById = useMemo(() => new Map(data.patients.map(x => [x.id, x])), [data.patients])
  const pickTherapist = (type, id) => therapistsFor(type).some(x => x.id === id) ? id : ''
  const addressFor = (type, id) => type === 'clinic' ? CLINIC_ADDRESS : patientById.get(id)?.address || ''

  // slot: { therapist_id, date, time } from an empty time on the day board
  const openVisit = (visit, slot) => {
    if (!visit) {
      const type = slot?.visit_type || (!slot || pickTherapist('home', slot.therapist_id) ? 'home' : 'clinic')
      open({ kind: 'visit', id: null, patient_id: '', date: toDateInput(new Date()), time: '', duration: '60', visit_type: type, therapist_id: '', treatment: '', address: addressFor(type, ''), fromSlot: !!slot?.therapist_id, ...slot })
      return
    }
    const start = new Date(visit.scheduled_start)
    open({ kind: 'visit', id: visit.id, patient_id: visit.patient_id, date: toDateInput(start), time: toTimeInput(start), duration: String(Math.round((new Date(visit.scheduled_end) - start) / 60000)), visit_type: visit.visit_type, therapist_id: visit.therapist_id || '', treatment: visit.treatment, address: visit.visit_address })
  }
  // Reception does not see the diagnosis. A new patient starts with an assessment, and a follow-up repeats the last treatment.
  const treatmentFor = id => patientById.get(id)?.last_treatment || treatmentsFor('')[0]
  const choosePatient = id => setForm(f => ({ ...f, patient_id: id, treatment: treatmentFor(id), address: addressFor(f.visit_type, id), therapist_id: (!f.fromSlot && pickTherapist(f.visit_type, patientById.get(id)?.assigned_therapist)) || f.therapist_id }))
  const chooseType = type => setForm(f => ({ ...f, visit_type: type, address: addressFor(type, f.patient_id), therapist_id: pickTherapist(type, f.therapist_id) }))
  const openPatient = patient => open({ kind: 'patient', id: patient.id, ...Object.fromEntries(patientFields.map(key => [key, patient[key] ?? ''])), referral_source: referralName(patient.referral_source) })
  // A new person always starts here. slot keeps the time that was pressed on the day board.
  const openBooking = (booking = null, start = '', slot) => { setTab('bookings'); setSearch(''); setNotice(''); open({ kind: 'booking', key: `${booking?.id} ${start}`, booking, start, slot }) }
  const visitFor = (id, slot) => { openVisit(null, slot); choosePatient(id) }
  const showDay = (start, visitId) => { setTab('appointments'); setSearch(''); setTherapist(''); setView('day'); setDay(startOfDay(start)); if (visitId) showVisit(visitId) }

  async function saveVisit() {
    if (!form.patient_id) { setError('Choose a patient.'); return }
    const start = new Date(`${form.date}T${form.time}`)
    const saved = await run('reception_save_appointment', {
      p_appointment_id: form.id, p_patient_id: form.patient_id, p_therapist_id: form.therapist_id, p_start: start.toISOString(),
      p_end: new Date(start.getTime() + Number(form.duration) * 60000).toISOString(), p_visit_type: form.visit_type, p_address: form.address, p_treatment: form.treatment
    }, form.id ? 'Appointment updated.' : `Appointment added for ${fmtDay(start)}, ${fmtClock(start)}.`)
    if (saved && form.waiting?.patient_id === form.patient_id) { await supabase.rpc('close_waiting', { p_role: 'receptionist', p_id: form.waiting.id, p_closed_as: 'booked' }); await load() }
    if (saved) showDay(start)
  }
  async function bookingSaved(result) {
    setForm(null); await load(); setNotice(result.text)
    if (result.appointment_id) showDay(result.start, result.appointment_id)
  }
  function savePatient() {
    const badPhone = phoneProblem(form.phone, data.patients.find(x => x.id === form.id)?.phone)
    if (badPhone) { setError(badPhone); return }
    const digits = value => String(value || '').replace(/\D/g, '')
    const same = data.patients.find(x => x.id !== form.id && digits(x.phone) === digits(form.phone))
    if (same && !form.sameOk) { set('sameOk', true); setError(`${same.full_name} already has this phone number. Press Save patient again if this is a different person.`); return }
    run('reception_save_patient', { p_patient_id: form.id, p_details: Object.fromEntries(patientFields.map(key => [key, String(form[key])])), p_booking_id: null }, `${form.full_name.trim()} saved.`)
  }

  const matching = data.appointments.filter(x => (!therapist || x.therapist_id === therapist) && matchesSearch(search, x.patient_name, x.phone, x.therapist_name, x.treatment, x.visit_address))
  const boardVisits = matching.map(x => ({ id: x.id, start: x.scheduled_start, end: x.scheduled_end, patient: x.patient_name, therapistId: x.therapist_id, therapist: x.therapist_name, status: x.status }))
  const showVisit = id => { setPicked(id); setTimeout(() => document.getElementById(`visit-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })) }
  const visits = view === 'day' ? matching.filter(x => sameDay(x.scheduled_start, day)) : matching
  // People join this list after their first completed visit. Until then they are in Bookings or Appointments.
  const patients = data.patients.filter(x => !x.is_lead && matchesSearch(search, x.full_name, patientNo(x), x.phone, x.address)).sort((a, b) => !!stops[a.id] - !!stops[b.id])
  const bookings = useMemo(() => data.bookings.map(x => ({ ...x, service: x.treatment })), [data.bookings])
  const canLead = can('bookings.manage'), canBook = can('patients.manage') && can('appointments.create')
  const tabs = [
    ...(canLead || canBook ? [{ key: 'bookings', label: 'Bookings', Icon: ClipboardList, count: bookings.filter(isDue).length }] : []),
    { key: 'appointments', label: 'Appointments', Icon: CalendarDays },
    { key: 'patients', label: 'Patients', Icon: Users }
  ]
  const active = tabs.some(x => x.key === tab) ? tab : 'appointments'

  // Search in the page head. It opens the person where the work on them is done.
  const findIn = (key, name, phone) => { setTab(key); setSearch(`${name} ${phone}`); setNotice(''); window.scrollTo(0, 0) }
  async function openFirstVisit(patient) {
    setNotice('')
    const now = new Date(), { data: found, error: failed } = await supabase.rpc('reception_data', { p_from: addDays(now, -365).toISOString(), p_to: addDays(now, 365).toISOString() })
    if (failed) { setNotice(`Could not load: ${failed.message}`); return }
    const mine = found.appointments.filter(x => x.patient_id === patient.id), visit = mine.find(x => isOpen(x) && new Date(x.scheduled_end) >= now) || mine.filter(isOpen).at(-1) || mine.at(-1)
    if (visit) showDay(visit.scheduled_start, visit.id)
    else setNotice(`${patient.full_name} has no visit in the last or next 12 months.`)
  }
  const people = useMemo(() => {
    const waiting = new Set(data.bookings.map(x => x.patient_id))
    return [
      ...data.patients.filter(x => !waiting.has(x.id)).map(x => ({ key: x.id, name: x.full_name, phone: x.phone, find: [patientNo(x), x.address], detail: x.is_lead ? x.address : patientNo(x),
        ...stops[x.id] ? { where: endLabels[endStage(stops[x.id])], tone: `s-${endStage(stops[x.id])}` } : x.is_lead ? { where: 'First visit booked', tone: 's-scheduled' } : { where: 'Patient', tone: 'completed' },
        onOpen: () => x.is_lead ? openFirstVisit(x) : findIn('patients', x.full_name, x.phone) })),
      ...data.bookings.map(x => ({ key: x.id, name: x.patient_name, phone: x.phone, find: [x.area, x.treatment, x.notes], detail: problemText(x.treatment, x.body_side), where: `Call: ${callText(x)}`, tone: isDue(x) ? 'requested' : 's-scheduled', onOpen: () => findIn('bookings', x.patient_name, x.phone) }))
    ]
  }, [data.patients, data.bookings, stops])

  const actionsOf = x => isOpen(x) && (can('appointments.edit') || can('appointments.cancel')) && <div className="appt-actions">
      {can('appointments.edit') && x.status === 'requested' && <button type="button" className="admin-mini primary" disabled={saving} onClick={() => run('reception_set_appointment_status', { p_appointment_id: x.id, p_status: 'confirmed' }, 'Appointment confirmed.')}>Confirm</button>}
      {can('appointments.edit') && <button type="button" className="admin-mini" onClick={() => openVisit(x)}>Reschedule</button>}
      {can('appointments.cancel') && <RowMenu label={x.patient_name} items={[
        { label: 'Cancel appointment', danger: true, onClick: () => open({ kind: 'close', visit: x, status: 'cancelled', reason: '' }) },
        new Date(x.scheduled_start) <= new Date() && { label: 'Mark no-show', danger: true, onClick: () => open({ kind: 'close', visit: x, status: 'no_show', reason: '' }) }]}/>}
    </div>
  const beside = look === 'blue' && active === 'appointments' && view === 'day', shown = beside && shownVisit(visits, picked)

  return <DeskShell access={access} role={role} tabs={tabs} tab={active} onTab={key => { setTab(key); setSearch(''); setNotice('') }} title={tabs.find(x => x.key === active).label}
    notice={notice} busy={busy} onRefresh={() => { setNotice(''); reloadAccess(); load() }} onSignOut={onSignOut} onSwitchRole={onSwitchRole}
    search={<PersonSearch people={people} value={search} onChange={setSearch} busy={busy} onNew={canLead || canBook ? () => openBooking() : undefined}/>}>

    {active !== 'patients' && <div className="admin-toolbar">
      {active === 'appointments' && <>
        {view === 'list' && <select className="appt-filter" value={range} onChange={e => setRange(e.target.value)} aria-label="Dates">{Object.entries(calendarPeriods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>}
        <select className="appt-filter" value={therapist} onChange={e => setTherapist(e.target.value)} aria-label="Therapist"><option value="">All therapists</option>{data.therapists.map(x => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select>
        <ViewSwitch view={view} onView={setView}/>
        {can('appointments.create') && <button type="button" className="admin-primary admin-add" onClick={() => openVisit(null)}><Plus size={16}/> Add appointment</button>}
      </>}
      {active === 'bookings' && <button type="button" className="admin-primary admin-add" onClick={() => openBooking()}><Plus size={16}/> New booking</button>}
    </div>}

    {active === 'appointments' && view === 'day' && <div className="beside"><DayBoard day={day} onDay={next => { setDay(next); setPicked(null) }} selected={beside ? shown?.id : picked} onPick={showVisit} visits={boardVisits}
      team={team} therapists={search ? [] : data.therapists.filter(x => !therapist || x.id === therapist)} onBook={can('appointments.create') ? (id, start) => openVisit(null, { therapist_id: id, date: toDateInput(start), time: toTimeInput(start) }) : undefined}/>
      {beside && <SidePanel label="Visit details" empty={!shown && (busy ? 'Loading appointments…' : 'No appointments on this day.')} {...shown && {
        name: shown.patient_name, phone: shown.phone, address: shown.visit_type === 'home' ? shown.visit_address : '',
        chips: <><span className={`admin-status ${shown.status}`}>{statusLabels[shown.status]}</span><span className="role-tag">{visitTypeLabels[shown.visit_type]}</span></>,
        facts: [['Time', `${fmtClock(shown.scheduled_start)} to ${fmtClock(shown.scheduled_end)}`, fmtDay(shown.scheduled_start)], ['Therapist', shown.therapist_name || 'Not assigned'], ['Treatment', shown.treatment],
          ['Problem', shown.problem && problemText(shown.problem, shown.body_side), shown.complaint], ['Address', shown.visit_type === 'home' && shown.visit_address], ['Reason', shown.reason]],
        children: actionsOf(shown) }}/>}</div>}
    {active === 'appointments' && view === 'week' && <WeekBoard visits={boardVisits} day={day} onDay={setDay} onOpenDay={next => { setDay(next); setPicked(null); setView('day') }}
      onPick={visit => { setDay(startOfDay(visit.start)); setView('day'); showVisit(visit.id) }}/>}

    {active === 'appointments' && view !== 'week' && <><div className={beside ? 'admin-table-wrap has-panel' : 'admin-table-wrap'}><table className="admin-table">
      <thead><tr><th>When</th><th>Patient</th><th>Treatment</th><th>Therapist</th><th>Place</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>{visits.map(x => <tr key={x.id} id={`visit-${x.id}`} className={picked === x.id ? 'is-picked' : ''}>
        <td>{view === 'day' ? <><strong>{fmtClock(x.scheduled_start)}</strong><small>to {fmtClock(x.scheduled_end)}</small></> : <><strong>{fmtDay(x.scheduled_start)}</strong><small>{fmtClock(x.scheduled_start)} – {fmtClock(x.scheduled_end)}</small></>}</td>
        <td><strong>{x.patient_name}</strong><small><a href={`tel:${x.phone}`}>{x.phone}</a></small></td>
        <td>{x.treatment}{x.problem && <small>{problemText(x.problem, x.body_side)}{x.complaint && `: ${x.complaint}`}</small>}</td><td>{x.therapist_name || 'Not assigned'}</td>
        <td>{visitTypeLabels[x.visit_type]}{x.visit_type === 'home' && <small>{x.visit_address}</small>}</td>
        <td><span className={`admin-status ${x.status}`}>{statusLabels[x.status]}</span>{x.reason && <small>{x.reason}</small>}</td>
        <td>{actionsOf(x) || '—'}</td>
      </tr>)}{!visits.length && <tr><td colSpan="7" className="admin-empty">{busy ? 'Loading appointments…' : 'No appointments for these dates.'}</td></tr>}</tbody>
    </table></div><Pager count={visits.length} reset={`${view} ${range} ${therapist} ${+day} ${search}`}/></>}

    {active === 'bookings' && <BookingList open={bookings} search={search} busy={busy} canLead={canLead} canBook={canBook}
      waiting={can('appointments.create') && { count: waiting.length, view: <WaitingList role="receptionist" list={waiting} patients={data.patients} therapistsFor={therapistsFor} hoursKnown={team.hours.length > 0} onBook={(x, slot) => visitFor(x.patient_id, slot || { waiting: x, visit_type: x.visit_type, duration: String(x.minutes) })} onChanged={text => { setNotice(text); load() }}/> }}
      onAppointment={x => x.patient_id ? visitFor(x.patient_id) : openBooking(x, 'appointment')} onCallLater={x => openBooking(x, 'later')} onDismiss={x => open({ kind: 'dismiss', booking: x })}/>}

    {active === 'patients' && <><div className="admin-table-wrap"><table className="admin-table">
      <thead><tr><th>Patient</th><th>Address</th><th>Found through</th><th>Therapist</th><th>Sessions and fee</th>{can('balances.view') && <th>Balance due</th>}<th>Actions</th></tr></thead>
      <tbody>{patients.map(x => <tr key={x.id}>
        <td><strong>{x.full_name}</strong><small>{patientNo(x)} · <a href={`tel:${x.phone}`}>{x.phone}</a></small>{stops[x.id] && <EndMark stop={stops[x.id]}/>}</td><td>{x.address || '—'}</td>
        <td>{referralText(x) || '—'}{x.referring_doctor && <small>{x.referring_doctor}</small>}</td>
        <td>{data.therapists.find(t => t.id === x.assigned_therapist)?.full_name || '—'}</td>
        <td>{x.sessions_planned ? `${x.sessions_done} of ${x.sessions_planned} done` : `${x.sessions_done} done`}<small>{x.default_session_fee != null ? `${money(x.default_session_fee)} each` : data.clinic_session_fee ? `${money(data.clinic_session_fee)} each, usual fee` : 'Fee not set'}</small></td>
        {can('balances.view') && <td>{x.balance > 0 ? <strong className="due">{money(x.balance)}</strong> : x.balance < 0 ? `${money(-x.balance)} advance` : 'Nothing due'}</td>}
        <td>{can('patients.manage') || can('payments.record') || can('appointments.create') ? <div className="appt-actions">
          {can('appointments.create') && <button type="button" className="admin-mini" onClick={() => visitFor(x.id)}>Add appointment</button>}
          {can('patients.manage') && <button type="button" className="admin-mini" onClick={() => openPatient(x)}>Edit</button>}
          {can('payments.record') && <button type="button" className="admin-mini" onClick={() => open({ kind: 'payment', patient: x, amount: '', method: 'upi', reference: '' })}>Record payment</button>}
          <RowMenu label={x.full_name} items={can('patients.manage') && (stops[x.id] || can('appointments.cancel')) ? endActions(x, stops[x.id], setStopping) : []}/>
        </div> : '—'}</td>
      </tr>)}{!patients.length && <tr><td colSpan="7" className="admin-empty">{busy ? 'Loading patients…' : search ? 'No matching patient. New people are in Bookings or Appointments until their first visit is completed.' : 'No patients yet. People appear here after their first completed visit.'}</td></tr>}</tbody>
    </table></div><Pager count={patients.length} reset={search}/></>}

    {form?.kind === 'visit' && <Sheet title={form.id ? 'Reschedule or edit appointment' : 'Add appointment'} onClose={() => setForm(null)} onSubmit={saveVisit} busy={saving} error={error} submitLabel="Save appointment"><div className="pf-grid">
      <div className="pf-wide pf-search-field"><span>Patient</span><PatientSearchSelect patients={data.patients} value={form.patient_id} onChange={choosePatient} disabled={!!form.id}/>
        {!form.id && !form.patient_id && canBook && <button type="button" className="linklike" onClick={() => openBooking(null, 'appointment', form.fromSlot ? { therapist_id: form.therapist_id, date: form.date, time: form.time } : undefined)}>New person? Start a booking</button>}</div>
      {!form.id && <StoppedNote stop={stops[form.patient_id]}/>}
      <label>Date<input required type="date" min={toDateInput(new Date())} value={form.date} onChange={e => set('date', e.target.value)}/></label>
      <label>Start time<input required type="time" value={form.time} onChange={e => set('time', e.target.value)}/></label>
      <label>Length<select value={form.duration} onChange={e => set('duration', e.target.value)}>{[...new Set([...durationOptions, Number(form.duration)])].sort((a, b) => a - b).map(m => <option key={m} value={m}>{m} minutes</option>)}</select></label>
      <label>Visit at<select value={form.visit_type} onChange={e => chooseType(e.target.value)}>{Object.entries(visitTypeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="pf-wide">Therapist<select required value={form.therapist_id} onChange={e => set('therapist_id', e.target.value)}><option value="">Choose a therapist</option>{therapistsFor(form.visit_type).map(x => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
      <FreeTimes role="receptionist" date={form.date} time={form.time} minutes={form.duration} type={form.visit_type} therapists={therapistsFor(form.visit_type)} therapistId={form.therapist_id} ignore={form.id} onTime={time => set('time', time)} onTherapist={id => set('therapist_id', id)}
        onWait={!form.id && form.patient_id && !form.waiting ? () => open({ kind: 'wait', start: { patient_id: form.patient_id, therapist_id: form.therapist_id, visit_type: form.visit_type, minutes: form.duration } }) : undefined}/>
      <label className="pf-wide">Treatment<select required value={form.treatment} onChange={e => set('treatment', e.target.value)}><option value="">Choose the patient first</option>{form.patient_id && [...new Set([...treatmentsFor(''), patientById.get(form.patient_id)?.last_treatment, form.treatment].filter(Boolean))].map(x => <option key={x}>{x}</option>)}</select></label>
      {form.visit_type === 'home' && <label className="pf-wide">Visit address<input required minLength={3} value={form.address} onChange={e => set('address', e.target.value)}/></label>}
    </div></Sheet>}

    {form?.kind === 'booking' && <BookingForm key={form.key} role="receptionist" booking={form.booking} start={form.start} slot={form.slot} clinicFee={data.clinic_session_fee} patients={data.patients} openLeads={bookings} therapistsFor={therapistsFor}
      canLead={canLead} canBook={canBook} onClose={() => setForm(null)} onSaved={bookingSaved} onUsePatient={id => visitFor(id, form.slot)} onOpenLead={x => openBooking(x, form.start, form.slot)}/>}

    {form?.kind === 'patient' && <Sheet title="Edit patient" onClose={() => setForm(null)} onSubmit={savePatient} busy={saving} error={error} submitLabel="Save patient"><div className="pf-grid">
      <label>Full name<input required minLength={2} maxLength={100} value={form.full_name} onChange={e => set('full_name', e.target.value)}/></label>
      <label>Phone number<input required type="tel" maxLength={20} value={form.phone} onChange={e => set('phone', typePhone(e.target.value))}/></label>
      <label className="pf-wide">Address<input required value={form.address} onChange={e => set('address', e.target.value)}/></label>
      <label>How did they find the clinic?<select required value={form.referral_source} onChange={e => set('referral_source', e.target.value)}><option value="">Choose one</option>{referralChoices(form.referral_source).map(x => <option key={x}>{x}</option>)}</select></label>
      <label>{form.referral_source === 'Hospital referral' ? 'Hospital or doctor name' : 'Referring doctor'}<input required={form.referral_source === 'Doctor referral'} value={form.referring_doctor} onChange={e => set('referring_doctor', e.target.value)} placeholder={form.referral_source === 'Doctor referral' ? 'Doctor’s name' : 'If any'}/></label>
      {form.referral_source === 'Other' && <label className="pf-wide">Describe the source<input required value={form.referral_source_other} onChange={e => set('referral_source_other', e.target.value)}/></label>}
      <label>Fee for one session (₹)<input required={!data.clinic_session_fee} type="number" min="0" inputMode="numeric" value={form.default_session_fee} onChange={e => set('default_session_fee', e.target.value)} placeholder={data.clinic_session_fee ? String(data.clinic_session_fee) : ''}/>{data.clinic_session_fee && <small>Leave empty for the usual fee of {money(data.clinic_session_fee)}.</small>}</label>
      <label>Date of birth (optional)<input type="date" max={toDateInput(new Date())} value={form.date_of_birth} onChange={e => set('date_of_birth', e.target.value)}/></label>
      <label className="pf-wide whatsapp-tick"><input type="checkbox" checked={form.whatsapp_consent} onChange={e => set('whatsapp_consent', e.target.checked)}/>Patient agrees to WhatsApp messages</label>
    </div></Sheet>}

    {form?.kind === 'wait' && <WaitingForm role="receptionist" start={form.start} patients={data.patients} therapistsFor={therapistsFor} onClose={() => setForm(null)} onSaved={text => { setForm(null); load(); setNotice(text) }}/>}

    {form?.kind === 'close' && <Sheet title={form.status === 'cancelled' ? 'Cancel appointment' : 'Mark as no-show'} intro={`${form.visit.patient_name} · ${fmtDay(form.visit.scheduled_start)}, ${fmtClock(form.visit.scheduled_start)}`} onClose={() => setForm(null)} busy={saving} error={error}
      onSubmit={() => run('reception_set_appointment_status', { p_appointment_id: form.visit.id, p_status: form.status, p_reason: form.reason }, form.status === 'cancelled' ? `Appointment cancelled.${waitingHint(waiting, form.visit)}` : 'Marked as no-show.')} submitLabel={form.status === 'cancelled' ? 'Cancel appointment' : 'Mark no-show'}>
      <div className="pf-grid"><label className="pf-wide">Reason<input required minLength={3} maxLength={300} autoFocus value={form.reason} onChange={e => set('reason', e.target.value)} placeholder="For example: patient is travelling"/></label></div></Sheet>}

    {stopping && <StopTreatment role="receptionist" change={stopping} canBringBack={can('appointments.create')} onClose={() => setStopping(null)} onDone={async text => { await load(); setNotice(text) }}/>}

    {form?.kind === 'dismiss' && <Sheet title="Dismiss this booking?" intro={`${form.booking.patient_name} · ${form.booking.phone}. The person leaves this list. The owner can still see it.`} onClose={() => setForm(null)} busy={saving} error={error}
      onSubmit={() => run('reception_set_booking_status', { p_booking_id: form.booking.id, p_status: 'cancelled' }, 'Booking dismissed.')} submitLabel="Dismiss"/>}

    {form?.kind === 'payment' && <Sheet title="Record payment" intro={form.patient.full_name} onClose={() => setForm(null)} busy={saving} error={error}
      onSubmit={() => run('reception_record_payment', { p_patient_id: form.patient.id, p_amount: Number(form.amount), p_method: form.method, p_reference: form.reference }, `₹${Number(form.amount).toLocaleString('en-IN')} recorded for ${form.patient.full_name}.`)} submitLabel="Save payment">
      <div className="pf-grid">
        <label>Amount (₹)<input required type="number" min="1" inputMode="numeric" value={form.amount} onChange={e => set('amount', e.target.value)}/></label>
        <label>Method<select value={form.method} onChange={e => set('method', e.target.value)}>{Object.entries(methodLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="pf-wide">Reference (optional)<input maxLength={100} value={form.reference} onChange={e => set('reference', e.target.value)}/></label>
      </div></Sheet>}
  </DeskShell>
}
