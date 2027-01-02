import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, FileText, LoaderCircle, Paperclip, Pencil, Split, X } from 'lucide-react'
import { CourseForm, CoursePart } from './Courses'
import { supabase } from './lib/supabase'
import { answerText, changedFields, columnOptions, fieldsOf, firstMissing, hasWarning, isEmpty, kindTitle, onlyShown, partsOf, signsFor, specialities, startAnswers, suggested, tableNote, warningSigns } from './lib/assessment'
import { fmtClock, fmtDate, toDateInput } from './lib/dates'
import { diagnosisGroups, isListedDiagnosis } from './lib/treatments'
import './assessment.css'

const BUCKET = 'clinical-files'
export const mustAssess = state => state === 'needed' || state === 'draft'
const when = v => `${fmtDate(v)}, ${fmtClock(v)}`

function useAssessments(role, patientId) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const reload = useCallback(async () => {
    const { data: found, error: failed } = await supabase.rpc('patient_assessments', { p_role: role, p_patient_id: patientId })
    if (failed) setError(failed.message); else { setError(''); setData(found) }
    return found
  }, [role, patientId])
  useEffect(() => { setData(null); reload() }, [reload])
  return { data, error, reload }
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

const Chips = ({ options, value, onPick, many, label }) => <div className="side-pick" role="group" aria-labelledby={label}>{options.map(([key, text]) => {
  const on = many ? (value || []).includes(key) : value === key
  return <button key={key} type="button" aria-pressed={on} className={on ? 'weekday-chip selected' : 'weekday-chip'} onClick={() => onPick(key, on)}>{text}</button> })}</div>

function Table({ field, answers, value = {}, onChange }) {
  const columns = field.columns(answers), rows = field.rows(answers), note = tableNote(field, value)
  return <div className={`as-grid of-${columns.length}`}>
    <div className="as-grid-head" aria-hidden="true"><span/>{columns.map(([key, label]) => <span key={key}>{label}</span>)}</div>
    {rows.map(name => <div key={name} className="as-grid-row"><span>{name}</span>{columns.map(([key, label, options]) => {
      const props = { 'aria-label': `${name}, ${label}`, value: value[name]?.[key] || '', onChange: e => onChange({ ...value, [name]: { ...value[name], [key]: e.target.value } }) }
      return options ? <select key={key} {...props}><option value="">–</option>{columnOptions(options, name).map(x => <option key={x}>{x}</option>)}</select> : <input key={key} maxLength={key === 'n' ? 80 : 6} {...props}/> })}</div>)}
    {note && <strong role="status">{note}</strong>}
  </div>
}

// Photos are made smaller on the phone before they are sent.
async function smallJpeg(file) {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, 2000 / Math.max(image.width, image.height)), canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale)
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((ok, no) => canvas.toBlob(blob => blob ? ok(blob) : no(new Error('empty')), 'image/jpeg', 0.8))
}
function Files({ value = [], folder, onAdd, onRemove, onBusy }) {
  const [state, setState] = useState('')
  async function add(event) {
    const files = [...event.target.files]; event.target.value = ''
    setState('busy'); onBusy(true)
    let problem = ''
    for (const file of files) {
      const pdf = file.type === 'application/pdf'
      if (pdf && file.size > 15 * 1048576) { problem = 'This PDF is larger than 15 MB. Take a photo of the main pages.'; continue }
      const blob = pdf ? file : await smallJpeg(file).catch(() => null)
      if (!blob) { problem = 'This file cannot be used. Add a photo or a PDF.'; continue }
      const path = `${folder}${crypto.randomUUID()}.${pdf ? 'pdf' : 'jpg'}`
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: pdf ? 'application/pdf' : 'image/jpeg' })
      if (error) problem = 'The file was not sent. Check your internet and add it again.'; else onAdd(path)
    }
    setState(problem); onBusy(false)
  }
  return <div className="as-files">
    <ReportFiles paths={value} onRemove={onRemove}/>
    <label className="admin-mini">{state === 'busy' ? <LoaderCircle size={18} className="spin"/> : <Paperclip size={18}/>} {state === 'busy' ? 'Sending…' : value.length ? 'Add another page' : 'Add photo or PDF'}
      <input type="file" accept="image/*,application/pdf" multiple disabled={state === 'busy'} onChange={add}/></label>
    {state && state !== 'busy' && <p role="alert">{state}</p>}
  </div>
}
function ReportFiles({ paths, onRemove }) {
  const [links, setLinks] = useState({})
  const list = paths.join('|')
  useEffect(() => {
    let open = true
    Promise.all(list.split('|').filter(Boolean).map(async path => [path, (await supabase.storage.from(BUCKET).createSignedUrl(path, 600)).data?.signedUrl])).then(rows => { if (open) setLinks(Object.fromEntries(rows)) })
    return () => { open = false }
  }, [list])
  return paths.length > 0 && <ul className="as-pages">{paths.map((path, i) => <li key={path}>
    <a href={links[path]} target="_blank" rel="noreferrer" aria-label={`Open page ${i + 1} of the report`}>{path.endsWith('.pdf') ? <span><FileText size={26}/>PDF</span> : links[path] ? <img src={links[path]} alt=""/> : <span>Loading…</span>}</a>
    {onRemove && <button type="button" aria-label={`Remove page ${i + 1}`} onClick={() => onRemove(path)}><X size={16}/></button>}</li>)}</ul>
}

function Diagnosis({ value = '', onChange }) {
  const [typing, setTyping] = useState(!!value && !isListedDiagnosis(value))
  return <><select value={typing ? '__other__' : value} onChange={e => { const other = e.target.value === '__other__'; setTyping(other); onChange(other ? '' : e.target.value) }}>
    <option value="">Choose one</option>
    {diagnosisGroups.map(group => <optgroup key={group.label} label={group.label}>{group.items.map(item => <option key={item.name}>{item.name}</option>)}</optgroup>)}
    <option value="__other__">Other diagnosis (type it)</option></select>
    {typing && <input maxLength={120} aria-label="Name of the diagnosis" placeholder="Name of the diagnosis" value={value} onChange={e => onChange(e.target.value)}/>}</>
}

function Field({ field, answers, change, folder, onBusy }) {
  const id = useId(), value = answers[field.key], set = v => change(() => ({ [field.key]: v }))
  const label = <>{field.label}{field.need && <em> needed</em>}</>
  const group = body => <div className="pf-search-field pf-wide" data-field={field.key}><span id={id}>{label}</span>{field.hint && <small>{field.hint}</small>}{body}</div>
  const alert = !isEmpty(value) && field.alert?.(value)
  const toggle = (key, on) => set(on ? value.filter(x => x !== key) : [...(value || []), key])
  switch (field.type) {
    case 'choice': return group(<Chips label={id} options={field.options.map(x => [x, x])} value={value} onPick={(key, on) => set(on ? '' : key)}/>)
    case 'chips': return group(<Chips many label={id} options={field.options.map(x => [x, x])} value={value} onPick={toggle}/>)
    case 'scale': return group(<><div className="as-scale" role="group" aria-labelledby={id}>{Array.from({ length: 11 }, (_, n) => String(n)).map(n => <button key={n} type="button" aria-pressed={value === n} onClick={() => set(value === n ? '' : n)}>{n}</button>)}</div><small>0 is no pain. 10 is the worst pain.</small></>)
    case 'warnings': return group(<><Chips many label={id} options={[...signsFor(answers).map(key => [key, warningSigns[key]]), ['none', 'None of these']]} value={value}
      onPick={(key, on) => set(on ? value.filter(x => x !== key) : key === 'none' ? ['none'] : [...(value || []).filter(x => x !== 'none'), key])}/>
      {hasWarning(answers) && <p className="as-warning" role="status"><AlertTriangle size={19}/> Do not start treatment before you are sure it is safe. Send the patient to a doctor if you have any doubt.</p>}</>)
    case 'table': return group(<Table field={field} answers={answers} value={value} onChange={set}/>)
    case 'files': return group(<Files value={value} folder={folder} onBusy={onBusy} onAdd={path => change(old => ({ files: [...(old.files || []), path] }))} onRemove={path => change(old => ({ files: old.files.filter(x => x !== path) }))}/>)
    case 'diagnosis': return <label className="pf-wide" data-field={field.key}><span>{label}</span><Diagnosis value={value} onChange={set}/></label>
    case 'select': return <label className="pf-wide" data-field={field.key}><span>{label}</span><select value={value || ''} onChange={e => set(e.target.value)}><option value="">Choose one</option>{field.options.map(x => <option key={x}>{x}</option>)}</select></label>
    case 'date': return <label data-field={field.key}><span>{label}</span><input type="date" min={field.past ? undefined : toDateInput(new Date())} max={field.past ? toDateInput(new Date()) : undefined} value={value || ''} onChange={e => set(e.target.value)}/></label>
    case 'long': if (field.fill) return group(<><textarea rows={2} maxLength={3000} aria-labelledby={id} placeholder={field.placeholder} value={value || ''} onChange={e => set(e.target.value)}/>
      {isEmpty(value) && <button type="button" className="as-fill" onClick={() => set(field.fill.text)}><strong>{field.fill.label}</strong> {field.fill.text}</button>}</>)
      return <label className="pf-wide" data-field={field.key}><span>{label}</span><textarea rows={2} maxLength={3000} placeholder={field.placeholder} value={value || ''} onChange={e => set(e.target.value)}/></label>
    default: return <label className={field.short ? '' : 'pf-wide'} data-field={field.key}><span>{label}</span><input maxLength={field.short ? 30 : 300} placeholder={field.placeholder} value={value || ''} onChange={e => set(e.target.value)}/>
      {alert && <span className="as-warning" role="status"><AlertTriangle size={19}/> {alert}</span>}</label>
  }
}

// The usual questions are open. The others wait in closed groups, so that the form stays short.
export function Fields({ fields, answers, ...rest }) {
  const groups = [...new Set(fields.map(field => field.more).filter(Boolean))]
  const draw = field => <Field key={field.key} field={field} answers={answers} {...rest}/>
  return <><div className="pf-grid">{fields.filter(field => !field.more).map(draw)}</div>
    {groups.length > 0 && <div className="as-more"><p>Open only what you need</p>{groups.map(name => {
      const mine = fields.filter(field => field.more === name), filled = mine.filter(field => !isEmpty(answers[field.key])).length
      return <details key={name}><summary>{name}{filled > 0 && <b>filled</b>}</summary><div className="pf-grid">{mine.map(draw)}</div></details> })}</div>}</>
}

// ---------------------------------------------------------------------------
// The form. A new assessment goes part by part and keeps itself after each one. The pencil opens one part only.
// ---------------------------------------------------------------------------

function AssessmentForm({ role, patientId, patientName, data, item, kind, speciality, only, onLeave, onFinished }) {
  const [answers, setAnswers] = useState(() => item?.answers || startAnswers(kind, data, speciality))
  const parts = partsOf(kind, answers).filter(part => !only || part.key === only)
  const [step, setStep] = useState(() => { const at = item && !only ? parts.findIndex(part => part.key === firstMissing(kind, item.answers)?.part) : 0; return at < 0 ? parts.length - 1 : at })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState('')
  const [unsaved, setUnsaved] = useState(false) // closing failed, so ask before the text is lost
  const saved = useRef({ id: item?.id || null, version: item?.version || null })
  const dirty = useRef(false)
  const top = useRef(null)
  const part = parts[step], last = step === parts.length - 1
  const change = make => { dirty.current = true; setError(''); setMissing(''); setUnsaved(false); setAnswers(old => ({ ...old, ...make(old) })) }

  useEffect(() => { top.current?.closest('.pf-modal')?.scrollTo(0, 0) }, [step])
  useEffect(() => { if (missing) document.querySelector(`.as-form [data-field="${missing}"]`)?.scrollIntoView({ block: 'center' }) }, [missing, step])

  async function send(finish) {
    setBusy(true); setError('')
    const { data: result, error: failed } = await supabase.rpc('save_assessment', { p_role: role, p_patient_id: patientId, p_id: saved.current.id, p_version: saved.current.version, p_kind: kind,
      p_answers: finish || only ? onlyShown(kind, answers) : answers, p_finish: finish })
    setBusy(false)
    if (failed) { setError(failed.message); return false }
    saved.current = result; dirty.current = false
    return true
  }
  async function go(to) { if (to !== step && (!dirty.current || await send(false))) setStep(to) }
  async function submit(event) {
    event.preventDefault()
    if (!last) { go(step + 1); return }
    const gap = firstMissing(kind, answers, only)
    if (gap) {
      const at = parts.findIndex(x => x.key === gap.part)
      if (at !== step && dirty.current && !await send(false)) return
      setStep(at); setMissing(gap.field); setError(gap.text); return
    }
    if (await send(!only)) onFinished(!only)
  }
  async function leave() {
    if (!dirty.current || unsaved) { onLeave(); return }
    if (only) { setUnsaved(true); setError('Your changes are not saved. Press Close again to leave without them.'); return }
    if (await send(false)) onLeave(); else setUnsaved(true)
  }

  return <form className="as-form" onSubmit={submit} ref={top}>
    <button type="button" className="pf-close" onClick={leave} disabled={busy} aria-label="Close"><X size={18}/></button>
    <h2>{only ? `Edit: ${part.title.toLowerCase()}` : patientName}</h2>
    <p className="pf-sub">{only ? `${patientName}. The earlier text stays in the record with the name and time.` : kindTitle(kind, answers)}</p>
    {!only && <nav className="as-steps" aria-label="Parts of the assessment">{parts.map((x, i) => <button key={x.key} type="button" aria-current={i === step ? 'step' : undefined} disabled={busy} onClick={() => go(i)}><b>{x.letter}</b><span>{x.short}</span></button>)}</nav>}
    {!only && kind === 'soap' && step === 0 && <div className="activity-views as-kinds" role="group" aria-label="Speciality">{Object.entries(specialities).map(([key, x]) => <button key={key} type="button" aria-pressed={answers.speciality === key} onClick={() => change(() => ({ speciality: key, warnings: [] }))}>{x.label}</button>)}</div>}
    {!only && <h3>{part.title}</h3>}
    <Fields key={part.key} fields={fieldsOf(part, answers)} answers={answers} change={change} folder={data.folder} onBusy={setBusy}/>
    {error && <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div>}
    <div className="pf-actions"><button type="button" className="pf-cancel" disabled={busy} onClick={only || step === 0 || unsaved ? leave : () => go(step - 1)}>{only || step === 0 || unsaved ? 'Close' : 'Back'}</button>
      <button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : only ? 'Save changes' : last ? 'Finish assessment' : 'Next'}</button></div>
  </form>
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function Answer({ field, value, answers }) {
  if (field.type === 'files') return <ReportFiles paths={value}/>
  if (field.type === 'table') {
    const all = field.columns(answers), rows = Object.entries(value).filter(([, row]) => !isEmpty(row)), columns = all.filter(([key]) => rows.some(([, row]) => row[key])), note = tableNote(field, value)
    return <><table className="as-table"><thead><tr><th/>{columns.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead><tbody>{rows.map(([name, row]) => <tr key={name}><th>{name}</th>{columns.map(([key]) => <td key={key}>{row[key] || '–'}</td>)}</tr>)}</tbody></table>{note}</>
  }
  const alert = field.alert?.(value)
  return <>{answerText(field, value)}{alert && <span className="as-alert">{alert}</span>}</>
}

function AssessmentView({ item, onEdit }) {
  const { kind, answers } = item
  // Each earlier text is compared with the one that replaced it.
  const history = item.earlier.map((old, i) => ({ ...old, next: item.earlier[i - 1] || item })).map(old => ({ ...old, fields: changedFields(kind, old.answers, old.next.answers) }))
  return <div className="as-view">
    <p className="as-by">{kindTitle(kind, answers)} · {fmtDate(item.finished_at)}{item.assessed_by && ` · ${kind === 'outside' ? 'Checked by' : 'By'} ${item.assessed_by}`}</p>
    {hasWarning(answers) && <p className="as-warning"><AlertTriangle size={19}/> Warning sign found: {answerText({ type: 'warnings' }, answers.warnings)}</p>}
    <div className="as-parts">{partsOf(kind, answers).map(part => <section key={part.key}>
      <header><b>{part.letter}</b><h4>{part.title}</h4><button type="button" className="as-pencil" aria-label={`Edit: ${part.title}`} title="Edit" onClick={() => onEdit(item, part.key)}><Pencil size={18}/></button></header>
      <dl>{fieldsOf(part, answers).filter(field => answerText(field, answers[field.key])).map(field => <div key={field.key} className={['table', 'files'].includes(field.type) ? 'is-wide' : ''}><dt>{field.label}</dt><dd><Answer field={field} value={answers[field.key]} answers={answers}/></dd></div>)}</dl>
    </section>)}</div>
    {history.length > 0 && <details className="as-history"><summary>Changed {history.length} {history.length === 1 ? 'time' : 'times'}. See the earlier text</summary><ol>{history.map(old => <li key={old.version}>
      <p><strong>{old.next.saved_by || 'Somebody'}</strong> changed this on {when(old.next.saved_at)}. Before that, it said:</p>
      <dl>{old.fields.map(field => <div key={field.key}><dt>{field.label}</dt><dd>{field.type === 'files' ? <ReportFiles paths={old.answers.files || []}/> : answerText(field, old.answers[field.key], old.answers) || 'Nothing'}</dd></div>)}</dl></li>)}</ol></details>}
  </div>
}

function AssessmentList({ data, onEdit }) {
  const [latest, ...older] = data.items.filter(x => x.finished_at)
  return <>{latest && <AssessmentView item={latest} onEdit={onEdit}/>}
    {older.map(item => <details key={item.id} className="as-older"><summary>Earlier assessment, {fmtDate(item.finished_at)}: {item.answers.diagnosis}</summary><AssessmentView item={item} onEdit={onEdit}/></details>)}</>
}

// The window. start: '' opens what fits: the unfinished one, the choice for a new patient, or the finished assessment.
// start: 'new' asks for the kind of a new one. start: { item, part } edits one part.
export function AssessmentSheet({ role, patientId, patientName, start = '', reason, onClose, onChanged, onTreat }) {
  const { data, error, reload } = useAssessments(role, patientId)
  const [open, setOpen] = useState(start === 'new' ? 'choose' : start ? { item: start.item, kind: start.item.kind, only: start.part } : null)
  const [done, setDone] = useState(false)
  const [other, setOther] = useState(false) // starting a course for a new problem
  const draft = data?.items.find(x => !x.finished_at), assessed = data?.items.some(x => x.finished_at)
  const view = !data ? 'wait' : open?.kind ? 'form' : done ? 'done' : open === 'choose' || (mustAssess(data.state) && open !== 'list') || !data.items.length ? draft ? 'form' : 'choose' : draft && open !== 'list' ? 'form' : 'list'
  const form = open?.kind ? open : draft && { item: draft, kind: draft.kind }

  async function finished(isNew) {
    await reload(); onChanged?.()
    if (isNew) { setOpen('list'); setDone(true) } else if (start) onClose(); else setOpen('list')
  }
  const close = () => { if (view === 'form') onChanged?.(); onClose() }

  return <div className="pf-backdrop no-print"><div className={`pf-modal as-modal is-${view}`} role="dialog" aria-modal="true" aria-label={`Assessment of ${patientName}`}>
    {view !== 'form' && <button type="button" className="pf-close" onClick={close} aria-label="Close"><X size={18}/></button>}
    {view === 'wait' && <><h2>{patientName}</h2>{error ? <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div> : <p className="pf-sub">Loading…</p>}</>}
    {view === 'form' && <AssessmentForm key={form.item?.id || form.kind} role={role} patientId={patientId} patientName={patientName} data={data} {...form} onLeave={close} onFinished={finished}/>}
    {view === 'choose' && <><h2>Assess {patientName}</h2><p className="pf-sub">{reason || (mustAssess(data.state) ? 'Treatment opens after the assessment is finished.' : 'The earlier records stay as they are.')}</p>
      <div className="as-choose">{Object.entries(specialities).map(([key, x]) => <button key={key} type="button" className={suggested(data) === key ? 'is-likely' : ''} onClick={() => setOpen({ kind: 'soap', speciality: key })}><strong>{x.label}</strong><span>{x.about}</span></button>)}</div>
      <button type="button" className="as-elsewhere" onClick={() => setOpen({ kind: 'outside' })}><Paperclip size={22}/><span><strong>Already assessed elsewhere</strong>Add the report and do a short check of your own</span></button>
      {assessed && !mustAssess(data.state) && <button type="button" className="as-elsewhere" onClick={() => setOther(true)}><Split size={22}/><span><strong>It is a new problem</strong>Start a new course, so that the two problems are not mixed</span></button>}</>}
    {view === 'done' && <div className="as-done"><CheckCircle2 size={44}/><h2>Assessment finished</h2><p className="pf-sub">{patientName}: {data.items.find(x => x.finished_at)?.answers.diagnosis}. {onTreat ? 'Now choose the treatment.' : 'The visit can now be completed.'}</p>
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={() => setDone(false)}>Read it again</button>{onTreat ? <button type="button" className="admin-primary" onClick={onTreat}>Choose treatment</button> : <button type="button" className="admin-primary" onClick={onClose}>Close</button>}</div></div>}
    {view === 'list' && <><h2>{patientName}</h2>{role !== 'owner' && <CoursePart role={role} patient={{ id: patientId, full_name: patientName }} onChanged={async () => { await reload(); setOpen(null); onChanged?.() }}/>}<AssessmentList data={data} onEdit={(item, part) => setOpen({ item, kind: item.kind, only: part })}/>
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={onClose}>Close</button><button type="button" className="admin-primary" onClick={() => setOpen(draft ? { item: draft, kind: draft.kind } : 'choose')}>{draft ? 'Continue the new assessment' : 'New assessment'}</button></div></>}
    {other && <CourseForm role={role} patient={{ id: patientId, full_name: patientName }} only="new" onClose={() => setOther(false)} onSaved={async () => { await reload(); setOther(false); setOpen(null); onChanged?.() }}/>}
  </div></div>
}

// The section in the owner's patient page.
export function AssessmentCard({ role, patientId, patientName, reloadKey, onChanged, onTreat }) {
  const { data, error, reload } = useAssessments(role, patientId)
  const [open, setOpen] = useState(null)
  const seen = useRef(reloadKey)
  const [wide] = useState(() => window.matchMedia('(min-width:761px)').matches) // on a phone the long record starts closed
  useEffect(() => { if (seen.current !== reloadKey) { seen.current = reloadKey; reload() } }, [reloadKey, reload])
  const draft = data?.items.some(x => !x.finished_at), any = data?.items.some(x => x.finished_at), fresh = any && mustAssess(data.state)
  return <section className={mustAssess(data?.state) ? 'as-card is-first no-print' : 'as-card no-print'} aria-label="Assessment">
    <header><div><h3>Assessment</h3>
      {data && !any && <p>{data.state === 'earlier' ? 'No assessment is saved. This patient was already under treatment, so nothing is blocked.' : draft ? 'Started, not finished. Treatment opens after it is finished.' : 'Not done yet. Treatment opens after the assessment.'}</p>}
      {fresh && !draft && <p>The new problem is not assessed yet. Treatment opens after the assessment.</p>}
      {any && draft && <p>A new assessment is started, not finished.</p>}</div>
      {data && <button type="button" className={any && !draft && !fresh ? 'admin-mini' : 'admin-mini primary'} onClick={() => setOpen({ start: any && !fresh ? 'new' : '' })}>{draft ? 'Continue assessment' : any && !fresh ? 'New assessment' : 'Start assessment'}</button>}</header>
    {error && <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div>}
    {any && <details className="as-read" open={wide && !fresh}><summary>{fresh ? 'Read the earlier assessment' : 'Read the assessment'}</summary><AssessmentList data={data} onEdit={(item, part) => setOpen({ start: { item, part } })}/></details>}
    {open && <AssessmentSheet role={role} patientId={patientId} patientName={patientName} start={open.start} onClose={() => { setOpen(null); reload() }} onChanged={onChanged} onTreat={() => { setOpen(null); reload(); onTreat() }}/>}
  </section>
}
