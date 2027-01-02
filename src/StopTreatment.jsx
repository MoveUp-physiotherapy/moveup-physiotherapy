import { useState } from 'react'
import { AlertCircle, CheckCircle2, X } from 'lucide-react'
import { ResultFields } from './Courses'
import ReasonDialog from './ReasonDialog'
import { supabase } from './lib/supabase'
import { fmtDay } from './lib/dates'

// A treatment ends in two ways: the patient stopped early, with a reason, or it was completed.
// The rules are in supabase/migrations/20261227060000_stopped_treatment.sql and 20261227080000_completed_treatment.sql.
const visits = n => `${n} coming ${n === 1 ? 'visit' : 'visits'}`
const completed = stop => stop.kind === 'completed'
const dayOf = stop => fmtDay(`${stop.stopped_on}T00:00`)
export const endStage = stop => completed(stop) ? 'finished' : 'stopped'
export const endLabels = { finished: 'Treatment completed', stopped: 'Stopped treatment' }
export const endText = stop => completed(stop) ? `Treatment completed on ${dayOf(stop)}` : `Treatment stopped on ${dayOf(stop)}. Reason: ${stop.reason}`
export const EndMark = ({ stop }) => <><span className={`admin-status s-${endStage(stop)}`}>{endLabels[endStage(stop)]}</span><small>{dayOf(stop)}{!completed(stop) && `: ${stop.reason}`}</small></>
export const EndNote = ({ stop, className = '', more = '', children }) => <div className={`end-note is-${endStage(stop)} ${className}`}>{completed(stop) ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}<span>{endText(stop)}.{more}</span>{children}</div>

// The two choices for a patient in treatment, or the way back for the others. choose opens the window below.
export const endActions = (patient, stop, choose) => stop ? [{ label: 'Restart treatment', onClick: () => choose({ patient, stop }) }]
  : [{ label: 'Treatment completed', onClick: () => choose({ patient, finish: true }) }, { label: 'Stop treatment', danger: true, onClick: () => choose({ patient }) }]

const cancelledText = count => count ? `${visits(count)} cancelled.` : 'There were no coming visits to cancel.'

// change: { patient, stop, finish } where stop is empty for a patient in treatment. onDone gets the sentence for the notice.
export default function StopTreatment({ role, change: { patient, stop, finish }, money, canBringBack = true, onClose, onDone }) {
  if (stop) return <Restart role={role} patient={patient} stop={stop} canBringBack={canBringBack} onClose={onClose} onDone={onDone}/>
  if (finish) return <Finish role={role} patient={patient} money={money} onClose={onClose} onDone={onDone}/>
  return <ReasonDialog kind="stopped" subtitle={patient.full_name} extra={money} onClose={onClose} onSubmit={async reason => {
    const { data, error } = await supabase.rpc('stop_treatment', { p_role: role, p_patient_id: patient.id, p_reason: reason })
    if (error) throw error
    await onDone(`✓ ${patient.full_name} is marked as stopped. ${cancelledText(data)}`)
  }}/>
}

// save returns the sentence for the notice, or stops with an error.
function Confirm({ title, button, save, onClose, onDone, children }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const close = () => { if (!busy) onClose() }
  async function submit(e) {
    e.preventDefault(); setBusy(true); setProblem('')
    try { await onDone(await save()); onClose() } catch (error) { setProblem(error.message); setBusy(false) }
  }
  return <div className="pf-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <form className="pf-modal" onSubmit={submit} role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="pf-close" onClick={close} aria-label="Close"><X size={18}/></button>
      <h2>{title}</h2>
      {children}
      {problem && <div className="admin-error"><AlertCircle size={16}/>{problem}</div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" disabled={busy} onClick={close}>Go back</button><button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : button}</button></div>
    </form>
  </div>
}

function Finish({ role, patient, money, onClose, onDone }) {
  const [result, setResult] = useState('')
  const [note, setNote] = useState('')
  // Reception marks the treatment as completed. The result is clinical, so the owner or the therapist writes it.
  async function save() {
    const { data, error } = await (role === 'owner' ? supabase.rpc('finish_course', { p_patient_id: patient.id, p_result: result, p_note: note }) : supabase.rpc('complete_treatment', { p_role: role, p_patient_id: patient.id }))
    if (error) throw error
    return `✓ The treatment of ${patient.full_name} is completed. ${cancelledText(data)}`
  }
  return <Confirm title="Treatment completed" button="Mark completed" save={save} onClose={onClose} onDone={onDone}>
    <p className="pf-sub">{patient.full_name}</p>
    <p className="pf-sub">Use this when the patient has finished the treatment. Coming visits are cancelled and the monthly schedule is switched off. Completed visits and payments stay. You can restart the treatment at any time.</p>
    {role === 'owner' && <ResultFields result={result} note={note} onResult={setResult} onNote={setNote}/>}
    {money && <p className="pf-sub"><strong>{money}</strong></p>}
  </Confirm>
}

function Restart({ role, patient, stop, canBringBack, onClose, onDone }) {
  const [back, setBack] = useState(false)
  async function save() {
    const { data, error } = await supabase.rpc('restart_treatment', { p_role: role, p_patient_id: patient.id, p_bring_back: back })
    if (error) throw error
    return `✓ ${patient.full_name} is in treatment again.${back ? ` ${visits(data.back)} put back.` : ' Book the next visit when you are ready.'}${data.taken ? ` ${visits(data.taken)} could not be put back, because the therapist is busy at that time.` : ''}`
  }
  return <Confirm title="Restart treatment" button="Restart treatment" save={save} onClose={onClose} onDone={onDone}>
    <p className="pf-sub">{patient.full_name}. {endText(stop)}.</p>
    {stop.can_return > 0 && canBringBack && <div className="pf-grid"><label className="pf-wide whatsapp-tick"><input type="checkbox" checked={back} onChange={e => setBack(e.target.checked)}/>Put back the {visits(stop.can_return)} that {stop.can_return === 1 ? 'was' : 'were'} cancelled</label></div>}
  </Confirm>
}

// Shown in a form that books a visit.
export const StoppedNote = ({ stop }) => stop ? <EndNote stop={stop} className="pf-wide" more=" Saving this starts the treatment again."/> : null
