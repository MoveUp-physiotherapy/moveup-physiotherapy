import { useState } from 'react'
import { CalendarDays, PhoneCall } from 'lucide-react'
import { Sheet } from './DeskShell'
import FreeTimes from './FreeTimes'
import TreatmentPicker from './TreatmentPicker'
import WeekdayPicker from './WeekdayPicker'
import { money, patientNo, referralChoices } from './lib/billing'
import { lastDigits, problemAreas, sideLabels } from './lib/bookings'
import { dayStart, durationOptions, fmtClock, fmtDay, toDateInput } from './lib/dates'
import { isPhone, phoneProblem, typePhone } from './lib/phone'
import { CLINIC_ADDRESS, visitTypeLabels } from './lib/roles'
import { supabase } from './lib/supabase'
import { isListedDiagnosis, treatmentsFor } from './lib/treatments'

const callDays = [['Tomorrow', 1], ['In 3 days', 3], ['In a week', 7]]

// The only way a new person enters the app. A lead needs four answers. The rest is asked when the appointment is set.
// booking: the open card, or null for a new person. slot: { therapist_id, date, time } from an empty time on the day board.
export default function BookingForm({ role, booking, start = '', slot, clinicFee, patients, openLeads, therapistsFor, canLead, canBook, onClose, onSaved, onUsePatient, onOpenLead }) {
  const owner = role === 'owner'
  const returning = !!booking?.patient_id // the first visit did not happen, so only the call-back day is asked here
  const firstType = !slot || therapistsFor('home').some(x => x.id === slot.therapist_id) ? 'home' : 'clinic'
  const [f, setF] = useState(() => ({
    patient_name: booking?.patient_name || '', phone: booking?.phone || '', service: booking?.service || '', body_side: booking?.body_side || '', notes: booking?.notes || '', area: booking?.area || '', whatsapp_consent: !!booking?.whatsapp_consent,
    call_back_on: '', address: booking?.area || '', referral_source: booking?.source === 'website' ? 'Website' : '', referral_source_other: '', referring_doctor: '', default_session_fee: '', date_of_birth: '',
    date: booking?.preferred_date >= toDateInput(new Date()) ? booking.preferred_date : '', time: '', therapist_id: '', duration: '60', visit_type: firstType,
    diagnosis: owner && isListedDiagnosis(booking?.service) ? booking.service : '', treatment: treatmentsFor('')[0], planned_sessions: '', repeat: false, weekdays: [], overlap_reason: '', ...slot
  }))
  const [next, setNext] = useState(start || (slot || !canLead ? 'appointment' : !canBook ? 'later' : ''))
  const [other, setOther] = useState(false) // another person with the same phone number
  const [clash, setClash] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = values => { setError(''); setClash(false); setF(old => ({ ...old, ...values })) }
  const set = key => event => change({ [key]: event.target.value })

  const digits = isPhone(f.phone) ? lastDigits(f.phone) : ''
  const known = digits && !returning ? [
    ...patients.filter(x => lastDigits(x.phone) === digits).map(x => ({ key: x.id, name: x.full_name, about: `(${patientNo(x)}) is already registered`, action: 'Book for this person', go: canBook && (() => onUsePatient(x.id)) })),
    ...openLeads.filter(x => x.id !== booking?.id && !x.patient_id && lastDigits(x.phone) === digits).map(x => ({ key: x.id, name: x.patient_name, about: 'is already in Bookings', action: 'Open this booking', go: () => onOpenLead(x) }))
  ] : []
  const stop = known.length > 0 && !other
  const therapists = therapistsFor(f.visit_type)

  async function save() {
    const problem = phoneProblem(f.phone, booking?.phone)
    if (problem) { setError(problem); return }
    if (stop) { setError('This phone number is already saved. Choose the person above, or say that this is somebody else.'); return }
    if (!next) { setError('Choose what happens next: set the appointment, or call back later.'); return }
    const card = Object.fromEntries(['patient_name', 'phone', 'service', 'body_side', 'notes', 'area', 'whatsapp_consent'].map(key => [key, f[key]]))
    if (next === 'later') {
      setBusy(true)
      const { error: failed } = await supabase.rpc('save_lead', { p_role: role, p_booking_id: booking?.id || null, p_card: card, p_call_back_on: f.call_back_on })
      setBusy(false)
      if (failed) { setError(failed.message); return }
      onSaved({ text: `✓ ${f.patient_name.trim()} is in Bookings. Call back on ${fmtDay(`${f.call_back_on}T00:00`)}.` })
      return
    }
    if (!therapists.some(x => x.id === f.therapist_id)) { setError('Choose a therapist.'); return }
    if (owner && !f.treatment) { setError('Choose at least one treatment.'); return }
    if (f.repeat && !f.weekdays.length) { setError('Choose the weekdays that repeat, or untick the weekly visits.'); return }
    const begin = new Date(`${f.date}T${f.time}`), address = f.visit_type === 'clinic' ? CLINIC_ADDRESS : f.address.trim()
    setBusy(true)
    const { data, error: failed } = await supabase.rpc('register_patient', {
      p_role: role, p_booking_id: booking?.id || null, p_card: { ...card, area: f.area || f.address.trim().slice(0, 120) },
      p_patient: Object.fromEntries(['address', 'referral_source', 'referral_source_other', 'referring_doctor', 'default_session_fee', 'date_of_birth'].map(key => [key, String(f[key])])),
      p_visit: { therapist_id: f.therapist_id, start: begin.toISOString(), end: new Date(+begin + Number(f.duration) * 60000).toISOString(), visit_type: f.visit_type, address,
        ...(owner && { treatment: f.treatment, diagnosis: f.diagnosis.trim(), planned_sessions: f.planned_sessions, overlap_reason: f.overlap_reason.trim() }) }
    })
    setBusy(false)
    if (failed) {
      if (failed.code === '23P01' && owner) setClash(true)
      setError(failed.code === '23P01' ? `This therapist already has a visit at that time. Choose another time or therapist${owner ? ', or write a reason below to book anyway' : ''}.` : failed.message)
      return
    }
    await onSaved({ ...data, start: begin, form: { ...f, visit_address: address }, text: `✓ ${f.patient_name.trim()} is booked for ${fmtDay(begin)}, ${fmtClock(begin)}.` })
  }

  const areas = !f.service || problemAreas.includes(f.service) ? problemAreas : [f.service, ...problemAreas]
  return <Sheet title={booking ? f.patient_name : 'New booking'} intro={returning ? 'The first visit did not happen. Choose the day to call again.' : ''} onClose={onClose} onSubmit={save} busy={busy} error={error}
    submitLabel={next === 'later' ? 'Save call-back' : clash && f.overlap_reason ? 'Book anyway' : next ? 'Save appointment' : 'Save'}>
    {!returning && <div className="pf-grid">
      <label>Full name<input required minLength={2} maxLength={100} autoFocus={!booking} autoComplete="off" value={f.patient_name} onChange={set('patient_name')}/></label>
      <label>Phone number<input required type="tel" maxLength={20} autoComplete="off" value={f.phone} onChange={event => { setOther(false); change({ phone: typePhone(event.target.value) }) }}/></label>
      {known.length > 0 && <div className="pf-wide known-person" role="status">
        {known.map(x => <div key={x.key}><p><strong>{x.name}</strong> {x.about}.</p>{x.go && <button type="button" className="admin-mini primary" onClick={x.go}>{x.action}</button>}</div>)}
        <label><input type="checkbox" checked={other} onChange={event => { setError(''); setOther(event.target.checked) }}/> This is somebody else, for example a family member</label>
      </div>}
      <label>Problem area<select required value={f.service} onChange={set('service')}><option value="">Choose one</option>{areas.map(x => <option key={x}>{x}</option>)}</select></label>
      <div className="pf-search-field"><span id="booking-side">Side, if there is one</span><div className="side-pick" role="group" aria-labelledby="booking-side">{Object.entries(sideLabels).map(([key, label]) =>
        <button key={key} type="button" aria-pressed={f.body_side === key} className={f.body_side === key ? 'weekday-chip selected' : 'weekday-chip'} onClick={() => change({ body_side: f.body_side === key ? '' : key })}>{label}</button>)}</div></div>
      <label className="pf-wide">Complaint, in the patient’s words (optional)<input maxLength={1000} value={f.notes} onChange={set('notes')} placeholder="For example: pain while climbing stairs"/></label>
      <label className="pf-wide whatsapp-tick"><input type="checkbox" checked={f.whatsapp_consent} onChange={event => change({ whatsapp_consent: event.target.checked })}/>Patient agrees to WhatsApp messages</label>
    </div>}

    {!returning && canLead && canBook && <div className="next-step" role="group" aria-label="What happens next">
      {[['appointment', 'Set appointment', CalendarDays], ['later', 'Call back later', PhoneCall]].map(([key, label, Icon]) =>
        <button key={key} type="button" aria-pressed={next === key} onClick={() => { setError(''); setNext(key) }}><Icon size={19} aria-hidden="true"/> {label}</button>)}
    </div>}

    {next === 'later' && <div className="pf-grid">
      <label>Call back on<input required type="date" min={toDateInput(new Date())} value={f.call_back_on} onChange={set('call_back_on')}/></label>
      <div className="pf-search-field"><span>Quick choice</span><div className="side-pick">{callDays.map(([label, days]) => { const day = toDateInput(dayStart(days)); return <button key={label} type="button" aria-pressed={f.call_back_on === day} className={f.call_back_on === day ? 'weekday-chip selected' : 'weekday-chip'} onClick={() => change({ call_back_on: day })}>{label}</button> })}</div></div>
      {!returning && <label className="pf-wide">Area (optional)<input minLength={2} maxLength={120} value={f.area} onChange={set('area')} placeholder="Where they live"/></label>}
    </div>}

    {next === 'appointment' && <div className="pf-grid">
      <label>Date<input required type="date" min={toDateInput(new Date())} value={f.date} onChange={set('date')}/></label>
      <label>Start time<input required type="time" value={f.time} onChange={set('time')}/></label>
      <label>Length<select value={f.duration} onChange={set('duration')}>{durationOptions.map(m => <option key={m} value={m}>{m} minutes</option>)}</select></label>
      <label>Visit at<select value={f.visit_type} onChange={event => change({ visit_type: event.target.value, therapist_id: therapistsFor(event.target.value).some(x => x.id === f.therapist_id) ? f.therapist_id : '' })}>{Object.entries(visitTypeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="pf-wide pf-one">Therapist<select required value={f.therapist_id} onChange={set('therapist_id')}><option value="">Choose a therapist</option>{therapists.map(x => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
      <FreeTimes role={role} date={f.date} time={f.time} minutes={f.duration} type={f.visit_type} therapists={therapists} therapistId={f.therapist_id} onTime={time => change({ time })} onTherapist={therapist_id => change({ therapist_id })}/>
      {clash && <label className="pf-wide">Reason for booking at the same time<input required minLength={5} value={f.overlap_reason} onChange={event => { setError(''); setF(old => ({ ...old, overlap_reason: event.target.value })) }} placeholder="e.g. both patients are in the same home"/></label>}
      <label className="pf-wide">Home address<input required minLength={3} maxLength={500} value={f.address} onChange={set('address')} placeholder="Full address"/></label>
      <label>How did they find the clinic?<select required value={f.referral_source} onChange={set('referral_source')}><option value="">Choose one</option>{referralChoices(f.referral_source).map(x => <option key={x}>{x}</option>)}</select></label>
      {['Doctor referral', 'Hospital referral'].includes(f.referral_source) && <label>{f.referral_source === 'Hospital referral' ? 'Hospital or doctor name' : 'Doctor’s name'}<input required={f.referral_source === 'Doctor referral'} value={f.referring_doctor} onChange={set('referring_doctor')}/></label>}
      {f.referral_source === 'Other' && <label>Describe the source<input required value={f.referral_source_other} onChange={set('referral_source_other')}/></label>}
      <label>Fee for one session (₹)<input required={!clinicFee} type="number" min="0" inputMode="numeric" value={f.default_session_fee} onChange={set('default_session_fee')} placeholder={clinicFee ? `Usual fee ${money(clinicFee)}` : ''}/></label>
      <label>Date of birth (optional)<input type="date" max={toDateInput(new Date())} value={f.date_of_birth} onChange={set('date_of_birth')}/></label>
      {owner && <>
        <label>Sessions planned (optional)<input type="number" min="1" max="500" inputMode="numeric" value={f.planned_sessions} onChange={set('planned_sessions')}/></label>
        <TreatmentPicker label="Provisional diagnosis (optional)" value={{ diagnosis: f.diagnosis, treatment: f.treatment }} onChange={({ diagnosis = f.diagnosis, treatment = f.treatment }) => change({ diagnosis, treatment })}/>
        <section className="monthly-setup-panel">
          <label className="monthly-setup-toggle"><input type="checkbox" checked={f.repeat} onChange={event => change({ repeat: event.target.checked })}/>
            <span><strong>Repeat every week until the end of the month</strong><small>Same time, place, therapist and treatment as the first visit.</small></span></label>
          {f.repeat && <div className="monthly-setup-fields"><div className="monthly-field wide"><span>Repeat on</span><WeekdayPicker value={f.weekdays} onChange={weekdays => change({ weekdays })}/></div></div>}
        </section>
      </>}
    </div>}
  </Sheet>
}
