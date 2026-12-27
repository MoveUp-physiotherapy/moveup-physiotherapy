import Pager from './Pager'
import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Eye, Search } from 'lucide-react'
import { Sheet } from './DeskShell'
import { supabase } from './lib/supabase'
import { toDateInput } from './lib/dates'
import { fmtDate, plural } from './lib/analytics'
import { matchesSearch } from './lib/search'
import { useTableCards } from './lib/useTableCards'

const PAGE = 50
const answerText = consent => !consent ? 'Not asked' : consent.may_use_data && consent.may_contact ? 'Agreed to both' : consent.may_use_data ? 'Agreed to data use' : consent.may_contact ? 'Agreed to contact' : 'Refused'
const answerClass = consent => !consent ? 'requested' : consent.may_use_data || consent.may_contact ? 'completed' : 'cancelled'

// Names are asked for only when the owner opens the list, because each opening is written to the clinic's log.
export default function AnalyticsPatients({ call, contactOnly = false, reloadKey }) {
  const [open, setOpen] = useState(false)
  if (!open) return <div className="analytics-gate">
    <p>{contactOnly ? 'This list shows only patients who agreed to be contacted about research.' : 'This list shows names, phone numbers, diagnosis and treatment of the patients who match the filters.'} Opening it is recorded in the clinic’s log.</p>
    <button type="button" className="admin-mini primary" onClick={() => setOpen(true)}><Eye size={16}/> Show names</button></div>
  return <PatientTable call={call} contactOnly={contactOnly} reloadKey={reloadKey}/>
}

function PatientTable({ call, contactOnly, reloadKey }) {
  useTableCards()
  const [rows, setRows] = useState(null)
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    setRows(null); setNotice(''); setLimit(PAGE)
    call('analytics_patients', { p_contact_only: contactOnly }).then(({ data, error: failed }) => {
      if (!current) return
      if (failed) setNotice(`Could not load: ${failed.message}`); else setRows(data)
    })
    return () => { current = false }
  }, [call, contactOnly, reloadKey])

  const openForm = row => { setError(''); setNotice(''); setForm({ row, answer: !row.consent ? 'none' : 'asked', use: row.consent?.may_use_data || false, contact: row.consent?.may_contact || false, asked_on: row.consent?.asked_on || toDateInput(new Date()), note: row.consent?.note || '' }) }
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  async function save() {
    const asked = form.answer === 'asked'
    const consent = asked ? { may_use_data: form.use, may_contact: form.contact, asked_on: form.asked_on, note: form.note.trim() || null } : null
    setBusy(true); setError('')
    const { error: failed } = await supabase.rpc('save_research_consent', { p_patient_id: form.row.id, p_may_use_data: asked ? form.use : null, p_may_contact: asked ? form.contact : null, p_asked_on: asked ? form.asked_on : null, p_note: asked ? form.note : null })
    setBusy(false)
    if (failed) { setError(failed.message); return }
    setRows(current => current.map(row => row.id === form.row.id ? { ...row, consent } : row).filter(row => !contactOnly || row.consent?.may_contact))
    setNotice(`✓ Answer of ${form.row.full_name} saved.`); setForm(null)
  }

  const good = notice.startsWith('✓')
  const found = (rows || []).filter(row => matchesSearch(search, row.full_name, row.phone, ...row.diagnoses, ...row.treatments))
  return <>
    {notice && <div className={good ? 'admin-notice ok' : 'admin-notice'} role="status">{good ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}{notice.replace(/^✓ /, '')}</div>}
    {!rows ? !notice && <div className="desk-empty">Loading…</div> : !rows.length ? <div className="desk-empty">{contactOnly ? 'No matching patient has agreed to be contacted yet. You can record the answer of a patient in the patient list.' : 'No completed sessions match. Try longer dates or fewer filters.'}</div> : <>
      <div className="admin-toolbar"><div className="admin-search"><Search size={17}/><input value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE) }} placeholder="Search name, phone, diagnosis or treatment" aria-label="Search this list"/></div><span>{plural(found.length, 'patient')}</span></div>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Patient</th><th>Diagnosis</th><th>Treatment given</th><th>Sessions</th><th>Therapist</th><th>Research</th><th>Action</th></tr></thead><tbody>
        {found.slice(0, limit).map(row => <tr key={row.id}><td><strong>{row.full_name}</strong><small>{row.phone}</small></td><td>{row.diagnoses.join(', ') || 'Not recorded'}{row.goals && <small>Goal: {row.goals}</small>}</td><td>{row.treatments.join(', ') || '—'}</td>
          <td>{row.sessions}<small>{row.first_day === row.last_day ? fmtDate(row.first_day) : `${fmtDate(row.first_day)} to ${fmtDate(row.last_day)}`}</small></td><td>{row.therapists.join(', ')}</td>
          <td><span className={`admin-status ${answerClass(row.consent)}`}>{answerText(row.consent)}</span></td><td><button type="button" className="admin-mini" onClick={() => openForm(row)}>{row.consent ? 'Change answer' : 'Record answer'}</button></td></tr>)}
        {!found.length && <tr><td colSpan="7" className="admin-empty">Nobody matches this search.</td></tr>}</tbody></table></div><Pager count={found.length}/>
      {found.length > limit && <button type="button" className="admin-mini" onClick={() => setLimit(limit + PAGE)}>Show more</button>}
    </>}
    {form && <Sheet title="Research consent" intro={form.row.full_name} onClose={() => setForm(null)} onSubmit={save} busy={busy} error={error} submitLabel="Save answer"><div className="pf-grid consent-form">
      <label className="pf-wide">Status<select value={form.answer} onChange={e => set('answer', e.target.value)}><option value="none">Not asked yet</option><option value="asked">The patient has answered</option></select></label>
      {form.answer === 'asked' && <>
        <label className="pf-wide consent-check"><input type="checkbox" checked={form.use} onChange={e => set('use', e.target.checked)}/>The clinic may use the records without the name for research</label>
        <label className="pf-wide consent-check"><input type="checkbox" checked={form.contact} onChange={e => set('contact', e.target.checked)}/>The clinic may contact the patient about studies</label>
        {!form.use && !form.contact && <p className="pf-wide analytics-note">With no tick, the answer is saved as refused.</p>}
        <label>Answered on<input type="date" required max={toDateInput(new Date())} value={form.asked_on} onChange={e => set('asked_on', e.target.value)}/></label>
        <label>Where is the signed form?<input maxLength={300} value={form.note} onChange={e => set('note', e.target.value)} placeholder="For example: file 12, clinic desk"/></label></>}
    </div></Sheet>}
  </>
}
