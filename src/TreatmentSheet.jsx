import { useEffect, useState } from 'react'
import { Sheet } from './DeskShell'
import TreatmentPicker from './TreatmentPicker'
import { supabase } from './lib/supabase'
import { joinTreatments, splitTreatments, suitsDiagnosis } from './lib/treatments'

// Edit a patient's diagnosis and treatment. role: 'owner' or the therapist role in use. The database checks it again.
export default function TreatmentSheet({ role, patientId, patientName, onClose, onSaved }) {
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let open = true
    supabase.rpc('patient_treatment', { p_role: role, p_patient_id: patientId }).then(({ data, error: failed }) => {
      if (!open) return
      if (failed) { setError(failed.message); return }
      const diagnosis = data.diagnosis || ''
      const saved = splitTreatments(data.treatment)
      setForm({ current: diagnosis, showDiagnosis: data.can_see_diagnosis, diagnosis, fixDiagnosis: false,
        treatment: joinTreatments(data.can_see_diagnosis ? saved.filter(name => suitsDiagnosis(name, diagnosis)) : saved) })
    })
    return () => { open = false }
  }, [role, patientId])

  async function save() {
    if (!form) return
    if (form.showDiagnosis && !form.diagnosis.trim()) { setError('Choose or type the diagnosis first.'); return }
    if (!form.treatment) { setError('Choose or write at least one treatment.'); return }
    setBusy(true); setError('')
    const { data: visits, error: failed } = await supabase.rpc('save_patient_treatment', {
      p_role: role, p_patient_id: patientId, p_diagnosis: form.showDiagnosis ? form.diagnosis.trim() : null, p_replace: form.fixDiagnosis, p_treatment: form.treatment
    })
    setBusy(false)
    if (failed) { setError(failed.message); return }
    onSaved(`✓ Treatment of ${patientName} saved. ${visits ? `${visits} open ${visits === 1 ? 'visit' : 'visits'} from today updated.` : 'There is no open visit to update.'}`)
  }

  return <Sheet title="Diagnosis and treatment" intro={`${patientName}. The treatment is also written on open visits from today. Completed visits do not change.`}
    onClose={onClose} onSubmit={save} busy={busy || !form && !error} error={error} submitLabel="Save treatment">
    {form && <div className="pf-grid"><TreatmentPicker current={form.current} showDiagnosis={form.showDiagnosis} value={form} onChange={change => { setError(''); setForm(f => ({ ...f, ...change })) }}/></div>}
  </Sheet>
}
