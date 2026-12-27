import { useState } from 'react'
import { AlertCircle, X } from 'lucide-react'
import ReasonDialog from './ReasonDialog'
import { supabase } from './lib/supabase'
import { fmtDay } from './lib/dates'

// A patient who stopped treatment before it was finished. The rules are in supabase/migrations/20261227060000_stopped_treatment.sql.
const visits = n => `${n} coming ${n === 1 ? 'visit' : 'visits'}`
export const stoppedText = stop => `Treatment stopped on ${fmtDay(`${stop.stopped_on}T00:00`)}. Reason: ${stop.reason}`

// change: { patient, stop } where stop is empty for a patient in treatment. onDone gets the sentence for the notice.
export default function StopTreatment({ role, change: { patient, stop }, money, canBringBack = true, onClose, onDone }) {
  if (stop) return <Restart role={role} patient={patient} stop={stop} canBringBack={canBringBack} onClose={onClose} onDone={onDone}/>
  return <ReasonDialog kind="stopped" subtitle={patient.full_name} extra={money} onClose={onClose} onSubmit={async reason => {
    const { data, error } = await supabase.rpc('stop_treatment', { p_role: role, p_patient_id: patient.id, p_reason: reason })
    if (error) throw error
    await onDone(`✓ ${patient.full_name} is marked as stopped. ${data ? `${visits(data)} cancelled.` : 'There were no coming visits to cancel.'}`)
  }}/>
}

function Restart({ role, patient, stop, canBringBack, onClose, onDone }) {
  const [back, setBack] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const close = () => { if (!busy) onClose() }
  async function submit(e) {
    e.preventDefault(); setBusy(true); setProblem('')
    const { data, error } = await supabase.rpc('restart_treatment', { p_role: role, p_patient_id: patient.id, p_bring_back: back })
    if (error) { setProblem(error.message); setBusy(false); return }
    await onDone(`✓ ${patient.full_name} is in treatment again.${back ? ` ${visits(data.back)} put back.` : ' Book the next visit when you are ready.'}${data.taken ? ` ${visits(data.taken)} could not be put back, because the therapist is busy at that time.` : ''}`)
    onClose()
  }
  return <div className="pf-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <form className="pf-modal" onSubmit={submit} role="dialog" aria-modal="true" aria-label="Restart treatment">
      <button type="button" className="pf-close" onClick={close} aria-label="Close"><X size={18}/></button>
      <h2>Restart treatment</h2>
      <p className="pf-sub">{patient.full_name}. {stoppedText(stop)}.</p>
      {stop.can_return > 0 && canBringBack && <div className="pf-grid"><label className="pf-wide whatsapp-tick"><input type="checkbox" checked={back} disabled={busy} onChange={e => setBack(e.target.checked)}/>Put back the {visits(stop.can_return)} that {stop.can_return === 1 ? 'was' : 'were'} cancelled</label></div>}
      {problem && <div className="admin-error"><AlertCircle size={16}/>{problem}</div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" disabled={busy} onClick={close}>Go back</button><button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : 'Restart treatment'}</button></div>
    </form>
  </div>
}

// Shown in a form that books a visit.
export const StoppedNote = ({ stop }) => stop ? <p className="stopped-note pf-wide"><AlertCircle size={16}/><span>{stoppedText(stop)}. Saving this starts the treatment again.</span></p> : null
