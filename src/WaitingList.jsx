import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Sheet } from './DeskShell'
import Pager from './Pager'
import PatientSearchSelect from './PatientSearchSelect'
import RowMenu from './RowMenu'
import WeekdayPicker, { WeekdaySummary } from './WeekdayPicker'
import { supabase } from './lib/supabase'
import { visitTypeLabels } from './lib/roles'
import { clock } from './lib/hours'
import { durationOptions, fmtClock, fmtDay, toDateInput, toTimeInput } from './lib/dates'
import './hours.css'

// again: anything that changes when the list must be read again, for example the visits.
export function useWaiting(role, allowed, again) {
  const [list, setList] = useState([])
  const load = useCallback(async () => { if (!allowed) return; const { data } = await supabase.rpc('waiting_patients', { p_role: role }); if (data) setList(data) }, [role, allowed])
  useEffect(() => { load() }, [load, again])
  return [list, load]
}

const timeText = x => x.from && x.to ? `${clock(x.from)} to ${clock(x.to)}` : x.from ? `after ${clock(x.from)}` : x.to ? `before ${clock(x.to)}` : 'any time'

// What the patient is waiting for. start: an entry of the list, or { patient_id, therapist_id, visit_type, minutes } for a new one.
export function WaitingForm({ role, start, patients, therapistsFor, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ patient_id: '', visit_type: 'home', minutes: 60, weekdays: [], ...start, therapist_id: start.therapist_id || '', from: start.from || '', to: start.to || '', note: start.note || '' }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = values => { setError(''); setF(x => ({ ...x, ...values })) }
  async function save() {
    if (!f.patient_id) { setError('Choose a patient.'); return }
    setBusy(true)
    const { error: failed } = await supabase.rpc('save_waiting', { p_role: role, p_patient_id: f.patient_id, p_therapist_id: f.therapist_id || null, p_visit_type: f.visit_type, p_minutes: Number(f.minutes), p_weekdays: f.weekdays, p_from: f.from || null, p_to: f.to || null, p_note: f.note })
    setBusy(false)
    if (failed) { setError(failed.message); return }
    onSaved(`✓ ${patients.find(x => x.id === f.patient_id)?.full_name || 'The patient'} is on the waiting list.`)
  }
  return <Sheet title={start.id ? 'Change what the patient is waiting for' : 'Add to the waiting list'} onClose={onClose} onSubmit={save} busy={busy} error={error} submitLabel="Save"><div className="pf-grid">
    <div className="pf-wide pf-search-field"><span>Patient</span><PatientSearchSelect patients={patients} value={f.patient_id} onChange={id => set({ patient_id: id })} disabled={!!start.id}/></div>
    <label>Visit at<select value={f.visit_type} onChange={e => set({ visit_type: e.target.value, therapist_id: therapistsFor(e.target.value).some(x => x.id === f.therapist_id) ? f.therapist_id : '' })}>{Object.entries(visitTypeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label>Length<select value={f.minutes} onChange={e => set({ minutes: e.target.value })}>{[...new Set([...durationOptions, Number(f.minutes)])].sort((a, b) => a - b).map(m => <option key={m} value={m}>{m} minutes</option>)}</select></label>
    <label className="pf-wide">Therapist<select value={f.therapist_id} onChange={e => set({ therapist_id: e.target.value })}><option value="">Any therapist</option>{therapistsFor(f.visit_type).map(x => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
    <div className="pf-wide pf-search-field"><span>Days that suit. Choose none if every day is fine.</span><WeekdayPicker value={f.weekdays} onChange={weekdays => set({ weekdays })}/></div>
    <label>Not before (optional)<input type="time" value={f.from} onChange={e => set({ from: e.target.value })}/></label>
    <label>Finished by (optional)<input type="time" value={f.to} onChange={e => set({ to: e.target.value })}/></label>
    <label className="pf-wide">Note (optional)<input maxLength={300} value={f.note} onChange={e => set({ note: e.target.value })} placeholder="For example: call the daughter"/></label>
  </div></Sheet>
}

// onBook(entry, slot): opens the booking form. slot is empty when no free time was pressed.
export default function WaitingList({ role, list, patients, therapistsFor, hoursKnown, onBook, onChanged }) {
  const [form, setForm] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function remove() {
    setBusy(true)
    const { error: failed } = await supabase.rpc('close_waiting', { p_role: role, p_id: removing.id, p_closed_as: 'removed' })
    setBusy(false)
    if (failed) { setError(failed.message); return }
    setRemoving(null); onChanged(`✓ ${removing.patient} is no longer on the waiting list.`)
  }
  const slotOf = (x, at) => ({ waiting: x, visit_type: x.visit_type, duration: String(x.minutes), therapist_id: at.therapist_id, date: toDateInput(new Date(at.start)), time: toTimeInput(new Date(at.start)) })
  return <>
    <div className="waiting-head"><p>{hoursKnown ? 'Free times of the next 14 days that suit each patient.' : role === 'owner' ? 'To see free times here, write the working hours in Team and roles.' : 'Free times appear here when the owner writes the working hours.'}</p>
      <button type="button" className="admin-mini" onClick={() => setForm({})}><Plus size={15}/> Add a patient</button></div>
    <div className="admin-table-wrap"><table className="admin-table waiting-list">
      <thead><tr><th>Patient</th><th>Waiting for</th><th>Since</th><th>Free times</th><th>Action</th></tr></thead>
      <tbody>{list.map(x => <tr key={x.id}>
        <td><strong>{x.patient}</strong><small><a href={`tel:${x.phone}`}>{x.phone}</a></small></td>
        <td>{x.weekdays.length ? <WeekdaySummary weekdays={x.weekdays}/> : 'Any day'}, {timeText(x)}<small>{x.therapist || 'Any therapist'} · {visitTypeLabels[x.visit_type]} · {x.minutes} minutes{x.note && ` · ${x.note}`}</small></td>
        <td>{fmtDay(x.since)}<small>{x.next_visit ? `Next visit ${fmtDay(x.next_visit)}, ${fmtClock(x.next_visit)}` : 'No visit booked'}</small></td>
        <td>{x.openings.length ? <div className="waiting-times">{x.openings.map(at => <button key={`${at.therapist_id} ${at.start}`} type="button" className="admin-mini" onClick={() => onBook(x, slotOf(x, at))}>{fmtDay(at.start)}, {fmtClock(at.start)}{!x.therapist_id && <small>{at.therapist}</small>}</button>)}</div> : hoursKnown ? 'None in 14 days' : '—'}</td>
        <td><div className="appt-actions"><button type="button" className="admin-mini" onClick={() => onBook(x, null)}>Other time</button>
          <RowMenu label={x.patient} items={[{ label: 'Change', onClick: () => setForm(x) }, { label: 'Remove from the list', danger: true, onClick: () => { setError(''); setRemoving(x) } }]}/></div></td>
      </tr>)}{!list.length && <tr><td colSpan="5" className="admin-empty">Nobody is waiting. Add a patient when no free time suits them.</td></tr>}</tbody>
    </table></div><Pager count={list.length}/>
    {form && <WaitingForm role={role} start={form} patients={patients} therapistsFor={therapistsFor} onClose={() => setForm(null)} onSaved={text => { setForm(null); onChanged(text) }}/>}
    {removing && <Sheet title="Remove from the waiting list?" intro={`${removing.patient} no longer waits. Booked visits stay as they are.`} onClose={() => setRemoving(null)} onSubmit={remove} busy={busy} error={error} submitLabel="Remove"/>}
  </>
}
