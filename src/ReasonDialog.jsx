import { useState } from 'react'
import { AlertCircle, X } from 'lucide-react'

// `min` matches the shortest reason the database accepts for each action.
const kinds = {
  cancelled: { title: 'Cancel visit', label: 'Reason for cancelling', button: 'Cancel this visit', min: 3, reasons: ['Patient asked to cancel', 'Patient is unwell', 'Patient is on leave', 'Therapist not available'] },
  no_show: { title: 'Mark as no-show', label: 'What happened?', button: 'Mark no-show', min: 3, reasons: ['Patient was not at home', 'Patient did not answer the call', 'Patient refused the visit'] },
  refunded: { title: 'Refund payment', label: 'Reason for the refund', note: 'This only records the refund. Return the money to the patient yourself.', button: 'Mark refunded', min: 5, reasons: ['Visit was cancelled', 'Patient paid extra', 'Treatment stopped early'] },
  void: { title: 'Void payment', label: 'Reason for the void', note: 'Use this only when the payment was entered by mistake.', button: 'Mark void', min: 5, reasons: ['Entered twice', 'Wrong amount entered', 'Wrong patient chosen'] },
  wrong_measure: { title: 'Take out this value', label: 'What was wrong?', note: 'It leaves the list and the graph. It stays in the records with your reason.', button: 'Take it out', min: 5, reasons: ['Wrong number typed', 'Wrong side chosen', 'Wrong patient chosen'] },
  undo_complete: { title: 'Undo completion', label: 'Why was it not completed?', note: 'The visit opens again and its session and charge are taken off. Payments of the patient stay as they are.', button: 'Undo completion', min: 5, reasons: ['Marked by mistake', 'Wrong patient chosen', 'The visit did not take place'] },
  stopped: { title: 'Stop treatment', label: 'Why did the patient stop?', note: 'All coming visits are cancelled and the monthly schedule is switched off. Completed visits and payments stay. You can restart the treatment at any time.', button: 'Stop treatment', min: 3, reasons: ['Feels better', 'Too costly', 'Moved or travelling', 'Went to another clinic', 'Not happy with the result', 'Health problem or hospital', 'Does not answer calls'] },
  early_complete: { title: 'This visit has not started yet', note: 'A visit can be marked completed only after its start time. If it already took place, change the visit to the actual time first, then mark it completed.' },
  early_no_show: { title: 'This visit has not started yet', note: 'A visit can be marked no-show only after its start time. If the patient has already said no, close this and use Cancel.' }
}

export function ruleMessage(error) {
  const text = error?.message || 'Please try again.'
  if (error?.code === '23P01' || text.includes('THERAPIST_TIME_CONFLICT')) return 'The therapist already has another visit at one of these times. Change the time or the therapist, then try again.'
  if (text.includes('APPOINTMENT_NOT_STARTED')) return 'This visit has not started yet. Change it to the actual time first, or wait until its start time.'
  return text
}

export default function ReasonDialog({ kind, subtitle, extra, onSubmit, onClose, onEdit }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const info = kinds[kind]
  const close = () => { if (!busy) onClose() }

  async function submit(e) {
    e.preventDefault(); setProblem('')
    if (reason.trim().length < info.min) { setProblem(`Write a reason of at least ${info.min} characters.`); return }
    setBusy(true)
    try { await onSubmit(reason.trim()); onClose() }
    catch (error) { setProblem(ruleMessage(error)); setBusy(false) }
  }

  return <div className="pf-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <form className="pf-modal" onSubmit={submit} role="dialog" aria-modal="true" aria-label={info.title}>
      <button type="button" className="pf-close" onClick={close} aria-label="Close"><X size={18}/></button>
      <h2>{info.title}</h2>
      <p className="pf-sub">{subtitle}</p>
      {info.note && <p className="pf-sub">{info.note}</p>}
      {extra && <p className="pf-sub"><strong>{extra}</strong></p>}
      {info.reasons && <>
        <div className="appt-actions" style={{ marginBottom: 14 }}>{info.reasons.map(text => <button key={text} type="button" className="admin-mini" aria-pressed={reason === text} disabled={busy} onClick={() => { setReason(text); setProblem('') }}>{text}</button>)}</div>
        <div className="pf-grid"><label className="pf-wide">{info.label}<input required value={reason} disabled={busy} onChange={e => setReason(e.target.value)} placeholder="Tap one above or write your own"/></label></div>
      </>}
      {problem && <div className="admin-error"><AlertCircle size={16}/>{problem}</div>}
      <div className="pf-actions">
        <button type="button" className="pf-cancel" disabled={busy} onClick={close}>Go back</button>
        {info.reasons ? <button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : info.button}</button>
          : kind === 'early_complete' && <button type="button" className="admin-primary" onClick={onEdit}>Change visit time</button>}
      </div>
    </form>
  </div>
}
