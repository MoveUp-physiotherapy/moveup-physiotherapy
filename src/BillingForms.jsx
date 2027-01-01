import { useState } from 'react'
import { Sheet } from './DeskShell'
import { supabase } from './lib/supabase'
import { chargeText, money } from './lib/billing'
import { phoneProblem, typePhone } from './lib/phone'
import { fmtDay } from './lib/dates'

export { Sheet }
export function useSave(onSaved) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(name, args, message) {
    setBusy(true); setError('')
    const { error: failed } = await supabase.rpc(name, args)
    setBusy(false)
    if (failed) setError(failed.message); else onSaved(message)
  }
  return { busy, error, setError, save }
}

// The usual fee of the clinic, and the lines printed at the top of a session report.
export function BillingSettings({ settings, onClose, onSaved }) {
  const { busy, error, setError, save } = useSave(onSaved)
  const [form, setForm] = useState({ fee: Number(settings?.default_session_fee) ? String(settings.default_session_fee) : '', address: settings?.address || '', phone: settings?.phone || '', registration: settings?.registration_number || '' })
  const set = key => event => setForm(current => ({ ...current, [key]: event.target.value }))
  function submit() {
    const badPhone = form.phone.trim() && phoneProblem(form.phone, settings?.phone)
    if (badPhone) { setError(badPhone); return }
    save('save_billing_settings', { p_session_fee: form.fee === '' ? null : Number(form.fee), p_address: form.address, p_phone: form.phone, p_registration_number: form.registration }, '✓ Fee and clinic details saved.')
  }
  return <Sheet title="Fee and clinic details" intro="A patient without a fee of their own is charged the usual fee. A new fee applies to sessions completed from now on. Old sessions do not change." onClose={onClose} busy={busy} error={error} submitLabel="Save" onSubmit={submit}>
    <div className="pf-grid">
      <label className="pf-wide">Usual fee for one session (₹)<input type="number" min="0" step="1" inputMode="numeric" value={form.fee} onChange={set('fee')} placeholder="Leave empty if there is no usual fee"/></label>
      <label className="pf-wide">Clinic address on reports<input maxLength={300} value={form.address} onChange={set('address')}/></label>
      <label>Clinic phone on reports<input type="tel" maxLength={20} value={form.phone} onChange={e => setForm(current => ({ ...current, phone: typePhone(e.target.value) }))}/></label>
      <label>Registration number (optional)<input maxLength={60} value={form.registration} onChange={set('registration')}/></label>
    </div></Sheet>
}

export function ChargeForm({ patient, session, suggested, onClose, onSaved }) {
  const { busy, error, save } = useSave(onSaved)
  const [charge, setCharge] = useState(String(session.session_charge ?? suggested ?? ''))
  const [status, setStatus] = useState(session.billing_status === 'waived' ? 'waived' : 'billed')
  const [reason, setReason] = useState('')
  const change = session.session_charge != null
  return <Sheet title={change ? 'Change the charge' : 'Set the charge'} intro={`${patient.full_name} · session on ${fmtDay(session.session_date)} · now: ${chargeText(session)}`} onClose={onClose} busy={busy} error={error} submitLabel="Save charge"
    onSubmit={() => save('set_session_charge', { p_session_id: session.id, p_charge: charge === '' ? null : Number(charge), p_billing_status: status, p_reason: reason }, status === 'waived' ? '✓ This session is now without charge.' : `✓ Charge set to ${money(charge)}.`)}>
    <div className="pf-grid">
      <label>Billing<select value={status} onChange={e => setStatus(e.target.value)}><option value="billed">Charged</option><option value="waived">No charge</option></select></label>
      {status === 'billed' && <label>Charge for this session (₹)<input required type="number" min="0" step="1" inputMode="numeric" value={charge} onChange={e => setCharge(e.target.value)}/></label>}
      {change && <label className="pf-wide">Reason<input required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="For example: discount agreed with the patient"/></label>}
    </div></Sheet>
}
