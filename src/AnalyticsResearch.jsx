import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Download } from 'lucide-react'
import { Sheet } from './DeskShell'
import { downloadCsv, plural } from './lib/analytics'
import AnalyticsPatients from './AnalyticsPatients'

export default function AnalyticsResearch({ call, from, to, reloadKey }) {
  const [data, setData] = useState(null)
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    call('research_summary').then(({ data: result, error: failed }) => {
      if (!current) return
      if (failed) setNotice(`Could not load: ${failed.message}`); else { setNotice(''); setData(result) }
    })
    return () => { current = false }
  }, [call, reloadKey])

  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  async function download() {
    setBusy(true); setError('')
    const { data: result, error: failed } = await call('analytics_export', { p_kind: 'cases', p_study: form.study, p_approval: form.approval, p_basis: form.basis })
    setBusy(false)
    if (failed) { setError(failed.message); return }
    const hidden = 'not shown'
    downloadCsv(`research-cases-${from}-to-${to}.csv`, [['Case', 'Diagnosis', 'Age group', 'Year of first session in period', 'Sessions', 'Weeks from first to last session', 'Treatments given'],
      ...result.rows.map(row => [row.case, row.diagnosis, row.age_group || hidden, row.start_year || hidden, row.sessions, row.weeks, row.treatments.join('; ')])])
    setForm(null); setNotice(`✓ File with ${plural(result.rows.length, 'case')} downloaded.`)
  }

  const good = notice.startsWith('✓')
  if (!data) return notice ? <div className="admin-notice" role="status"><AlertCircle size={16}/>{notice}</div> : <div className="desk-empty">Loading…</div>
  const min = data.smallest_group
  const usable = form?.basis === 'waiver' ? data.patients - data.refused_data : data.may_use_data
  return <>
    {notice && <div className={good ? 'admin-notice ok' : 'admin-notice'} role="status">{good ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}{notice.replace(/^✓ /, '')}</div>}
    <div className="kpi-grid">{[['Patients who match', data.patients], ['Agreed to data use', data.may_use_data], ['Agreed to contact', data.may_contact], ['Not asked yet', data.not_asked]].map(([label, value]) => <article key={label} className="kpi"><small>{label}</small><strong>{value}</strong></article>)}</div>
    <section className="analytics-card">
      <h2>Research file without names</h2>
      <p>One line for each patient: diagnosis, age group, year, number of sessions, weeks of treatment and treatments given. Names, phone numbers, addresses and exact dates are never in it. A diagnosis, age group or year shared by fewer than {min} patients in the file is hidden. So is a treatment that fewer than {min} patients of the clinic had.</p>
      {data.patients < min ? <p className="analytics-note">The file needs at least {min} matching patients. Choose longer dates or more diagnoses.</p>
        : <button type="button" className="admin-mini primary" onClick={() => { setError(''); setNotice(''); setForm({ study: '', approval: '', basis: 'consent' }) }}><Download size={16}/> Prepare file</button>}
    </section>
    <section className="analytics-card">
      <h2>Patients you may contact</h2>
      <AnalyticsPatients call={call} contactOnly reloadKey={reloadKey}/>
    </section>
    {form && <Sheet title="Research file" intro="The study, the approval number and the filters are recorded in the clinic’s log." onClose={() => setForm(null)} onSubmit={download} busy={busy} error={error} submitLabel="Download file"><div className="pf-grid">
      <label className="pf-wide">Name of the study<input required minLength={3} maxLength={200} value={form.study} onChange={e => set('study', e.target.value)}/></label>
      <label className="pf-wide">Ethics committee approval number<input required minLength={3} maxLength={100} value={form.approval} onChange={e => set('approval', e.target.value)}/></label>
      <label className="pf-wide">Whose records<select value={form.basis} onChange={e => set('basis', e.target.value)}><option value="consent">Only patients who agreed</option><option value="waiver">All except patients who refused (the committee waived consent)</option></select></label>
      <p className="pf-wide analytics-note">{plural(usable, 'patient')} can be in this file. It needs at least {min}.</p>
    </div></Sheet>}
  </>
}
