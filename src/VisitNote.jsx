import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, CloudOff, LoaderCircle, Lock, NotebookPen, X } from 'lucide-react'
import { Fields } from './Assessment'
import { MeasureIcon, MeasureSheet } from './Measures'
import { supabase } from './lib/supabase'
import { answerText, fieldsOf } from './lib/assessment'
import { fmtClock, fmtDate, fmtDay } from './lib/dates'
import { changes, dropLocal, keepLocal, localNote, missingIn, noteFields, noteParts, same, tidy } from './lib/visitNote'

const when = v => `${fmtDate(v)}, ${fmtClock(v)}`
// An error with a code is an answer of the server. Without a code, the server was not reached.
async function call(name, args) {
  try { const { data, error } = await supabase.rpc(name, args); return error ? { error: error.message, offline: !error.code, clash: error.code === '40001' } : { data } }
  catch { return { error: 'No connection', offline: true } }
}

// states: which visits have a note. todo: the notes to finish.
export function useNoteStates(role, allowed) {
  const [data, setData] = useState({ states: {}, todo: [] })
  const reload = useCallback(async () => { if (allowed) { const { data: found } = await call('visit_note_states', { p_role: role }); if (found) setData(found) } }, [role, allowed])
  useEffect(() => { reload() }, [reload])
  return { ...data, reload, stateOf: id => data.states[id] || (localNote(id) ? 'draft' : '') }
}
export const noteLabel = state => ({ signed: 'Visit note', draft: 'Continue note' })[state] || 'Write note'

const Answers = ({ answers }) => <div className="as-parts vn-parts">{noteParts(answers).map(part => <section key={part.letter}>
  <header><b>{part.letter}</b><h4>{part.title}</h4></header>
  <dl>{part.fields.map(field => <div key={field.key}><dt>{field.label}</dt><dd>{answerText(field, answers[field.key])}</dd></div>)}</dl></section>)}</div>

function NoteView({ note }) {
  const history = note.corrections.map((old, i) => ({ ...old, list: changes(old.answers, note.corrections[i - 1]?.answers || note.answers) }))
  return <div className="as-view">
    <Answers answers={note.answers}/>
    {note.signed_at ? <p className="as-by vn-signed"><Lock size={16}/> Signed by {note.signed_by} on {when(note.signed_at)}</p> : <p className="as-by">Not signed yet. Last saved by {note.saved_by} on {when(note.saved_at)}</p>}
    {history.length > 0 && <section className="vn-history"><h4>Corrected {history.length} {history.length === 1 ? 'time' : 'times'}</h4>{history.map(x => <div key={x.version}>
      <p><strong>{x.by || 'Somebody'}</strong>, {when(x.at)}. Reason: {x.reason}</p>
      <table className="as-table"><thead><tr><th/><th>Before</th><th>After</th></tr></thead><tbody>{x.list.map(row => <tr key={row.label}><th>{row.label}</th><td>{row.was}</td><td>{row.now}</td></tr>)}</tbody></table></div>)}</section>}
  </div>
}

const Head = ({ data, title, onClose, busy }) => <><button type="button" className="pf-close" onClick={onClose} disabled={busy} aria-label="Close"><X size={18}/></button>
  <h2>{title || data.patient_name}</h2><p className="pf-sub">{title ? `${data.patient_name} · ` : 'Visit note · '}{fmtDay(data.scheduled_start)}, {fmtClock(data.scheduled_start)}</p></>
const Problem = ({ children }) => children ? <div className="admin-error" role="alert"><AlertCircle size={16}/>{children}</div> : null
const showField = key => setTimeout(() => document.querySelector(`.vn-form [data-field="${key}"]`)?.scrollIntoView({ block: 'center' }))

const savedLines = {
  saved: at => <><CheckCircle2 size={16}/> Saved at {fmtClock(at)}</>, saving: () => <><LoaderCircle size={16} className="spin"/> Saving…</>,
  offline: () => <><CloudOff size={16}/> No internet. Your text is kept on this device and will be sent by itself.</>,
  lost: () => <><CloudOff size={16}/> No internet. Do not close this page before it is saved.</>
}

function NoteForm({ role, id, data, canMeasure, onMeasure, onLeave, onSigned, onReload }) {
  const [kept] = useState(() => { const found = localNote(id, data.me); if (found && same(found.answers, data.note?.answers || {})) { dropLocal(id); return null } return found })
  const [clash, setClash] = useState(() => !!kept && (kept.version ?? null) !== (data.note?.version ?? null)) // the server has a newer text than this browser started from
  const [answers, setAnswers] = useState(() => kept?.answers || data.note?.answers || {})
  const [saved, setSaved] = useState(() => kept && !clash ? { state: 'saving' } : data.note ? { state: 'saved', at: data.note.saved_at } : { state: '' })
  const [signing, setSigning] = useState(false)
  const [error, setError] = useState('')
  const version = useRef(data.note?.version ?? null)
  const latest = useRef(answers), sent = useRef(data.note?.answers || {}), queue = useRef(Promise.resolve()), timer = useRef(null), closed = useRef(false)
  const unsure = useRef([]) // texts that were sent, but no answer came back

  // One save at a time, always with the newest text.
  const save = useCallback(sign => {
    clearTimeout(timer.current)
    const job = queue.current.then(async () => {
      if (closed.current) return true
      const now = tidy(latest.current)
      if (!sign && same(now, sent.current)) { dropLocal(id); setSaved(old => old.state === 'saved' || !version.current ? old : { state: 'saved', at: new Date() }); return true }
      setSaved({ state: 'saving' })
      const send = () => call('save_visit_note', { p_role: role, p_appointment_id: id, p_version: version.current, p_answers: now, p_sign: !!sign })
      let { data: done, error: failed, offline, clash: refused } = await send()
      if (refused) {
        // If the other text is one that this page sent itself, nobody else changed the note.
        const { data: found } = await call('visit_note', { p_role: role, p_appointment_id: id })
        if (found?.note && !found.note.signed_at && unsure.current.some(text => same(text, found.note.answers))) { version.current = found.note.version; ({ data: done, error: failed, offline, clash: refused } = await send()) }
      }
      if (offline) unsure.current.push(now)
      if (failed) {
        setSaved({ state: offline ? localNote(id) ? 'offline' : 'lost' : '' })
        if (offline) { if (sign) setError('No internet. The note is not signed yet. Press Sign note again when you are connected.'); else timer.current = setTimeout(() => save(false), 8000) }
        else if (refused) { keepLocal(id, { me: data.me, version: version.current, answers: tidy(latest.current) }); onReload() } else setError(failed)
        return false
      }
      version.current = done.version; sent.current = now
      if (sign) closed.current = true
      if (sign || same(tidy(latest.current), now)) dropLocal(id)
      else keepLocal(id, { me: data.me, version: done.version, answers: tidy(latest.current) })
      setSaved({ state: 'saved', at: done.saved_at })
      return true
    })
    queue.current = job.catch(() => false)
    return job
  }, [role, id, data.me]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (kept && !clash) save(false)
    const online = () => { if (!same(tidy(latest.current), sent.current)) save(false) }
    window.addEventListener('online', online)
    return () => { window.removeEventListener('online', online); clearTimeout(timer.current) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function change(make) {
    const next = { ...latest.current, ...make(latest.current) }
    latest.current = next; setAnswers(next); setError('')
    const safe = keepLocal(id, { me: data.me, version: version.current, answers: tidy(next) })
    setSaved(old => ({ state: old.state === 'offline' || old.state === 'lost' ? safe ? 'offline' : 'lost' : 'saving' }))
    clearTimeout(timer.current); timer.current = setTimeout(() => save(false), 1200)
  }
  async function sign(event) {
    event.preventDefault()
    const gap = missingIn(answers)
    if (gap) { setError(gap.need); showField(gap.key); return }
    setSigning(true); setError('')
    const done = await save(true)
    setSigning(false)
    if (done) onSigned()
  }
  async function leave() {
    if (signing) return
    if (!clash && !same(tidy(latest.current), sent.current)) await Promise.race([save(false), new Promise(ok => setTimeout(ok, 2500))])
    onLeave()
  }
  function choose(mine) {
    if (mine) { setClash(false); setSaved({ state: 'saving' }); keepLocal(id, { me: data.me, version: version.current, answers: kept.answers }); save(false) }
    else { dropLocal(id); onReload() }
  }

  if (clash) return <><Head data={data} onClose={onLeave}/>
    <p className="as-warning"><AlertCircle size={19}/> {data.note?.signed_at ? 'This note was signed somewhere else, and this device has a different text.' : 'This note was changed somewhere else, and this device has a different text. Choose which one to keep.'}</p>
    <h3>On this device</h3><Answers answers={kept.answers}/>
    <h3>Saved in the clinic</h3><Answers answers={data.note?.answers || {}}/>
    <div className="pf-actions">{!data.note?.signed_at && <button type="button" className="pf-cancel" onClick={() => choose(true)}>Keep this device’s text</button>}<button type="button" className="admin-primary" onClick={() => choose(false)}>Keep the clinic’s text</button></div></>

  const last = data.last
  return <form className="as-form vn-form" onSubmit={sign}>
    <Head data={data} onClose={leave} busy={signing}/>
    {last && <details className="vn-last"><summary>Last visit, {fmtDay(last.scheduled_start)}: {last.answers.given}</summary><Answers answers={last.answers}/></details>}
    {canMeasure && <button type="button" className="admin-mini vn-measure" onClick={onMeasure}><MeasureIcon size={16}/> Measure</button>}
    <Fields fields={fieldsOf({ fields: noteFields(data.planned) }, answers)} answers={answers} change={change}/>
    <Problem>{error}</Problem>
    <div className="pf-actions vn-actions"><p className={`vn-saved is-${saved.state}`} role="status">{savedLines[saved.state]?.(saved.at) || 'The note saves by itself while you write.'}</p><button type="button" className="pf-cancel" onClick={leave} disabled={signing}>Finish later</button><button className="admin-primary" disabled={signing}>{signing ? 'Signing…' : 'Sign note'}</button></div>
  </form>
}

function CorrectForm({ role, id, data, onBack, onDone }) {
  const [answers, setAnswers] = useState(data.note.answers)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    const gap = missingIn(answers)
    if (gap) { setError(gap.need); showField(gap.key); return }
    if (same(answers, data.note.answers)) { setError('Nothing is changed yet.'); return }
    if (reason.trim().length < 5) { setError('Write the reason for the correction.'); return }
    setBusy(true); setError('')
    const { error: failed, offline } = await call('correct_visit_note', { p_role: role, p_appointment_id: id, p_version: data.note.version, p_answers: tidy(answers), p_reason: reason })
    setBusy(false)
    if (failed) setError(offline ? 'No internet. The correction is not saved. Try again when you are connected.' : failed); else onDone()
  }
  return <form className="as-form vn-form" onSubmit={submit}>
    <Head data={data} title="Correct the note" onClose={onBack} busy={busy}/>
    <Fields fields={fieldsOf({ fields: noteFields(data.planned) }, answers)} answers={answers} change={make => { setError(''); setAnswers(old => ({ ...old, ...make(old) })) }}/>
    <div className="pf-grid"><label className="pf-wide"><span>Reason for the correction<em> needed</em></span><input maxLength={500} placeholder="For example: wrong side written" value={reason} onChange={e => { setError(''); setReason(e.target.value) }}/><small>The earlier text stays in the record with your name and the time.</small></label></div>
    <Problem>{error}</Problem>
    <div className="pf-actions"><button type="button" className="pf-cancel" onClick={onBack} disabled={busy}>Back</button><button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : 'Save correction'}</button></div>
  </form>
}

// The note of one visit: the form while it is open, the locked text after it is signed.
export function NoteSheet({ role, id, canMeasure, onClose, onChanged }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [correcting, setCorrecting] = useState(false)
  const [round, setRound] = useState(0)
  const [measuring, setMeasuring] = useState(false)
  const reload = useCallback(async () => {
    const { data: found, error: failed, offline } = await call('visit_note', { p_role: role, p_appointment_id: id })
    if (failed) setError(offline ? 'No internet. Open the note again when you are connected.' : failed); else {
      if (found.note && localNote(id, found.me) && same(localNote(id, found.me).answers, found.note.answers)) dropLocal(id)
      setError(''); setData(found); setRound(n => n + 1)
    }
  }, [role, id])
  useEffect(() => { reload() }, [reload])
  const leave = () => { onChanged?.(); onClose() }
  const done = async () => { setCorrecting(false); await reload(); onChanged?.() }
  const signed = data?.note?.signed_at && !localNote(id, data.me)
  const box = useRef(null)
  useEffect(() => { box.current?.scrollTo(0, 0) }, [correcting, round])
  return <><div className="pf-backdrop no-print"><div ref={box} className="pf-modal as-modal vn-modal" role="dialog" aria-modal="true" aria-label="Visit note">
    {!data ? <><button type="button" className="pf-close" onClick={onClose} aria-label="Close"><X size={18}/></button><h2>Visit note</h2>{error ? <Problem>{error}</Problem> : <p className="pf-sub">Loading…</p>}</>
      : correcting ? <CorrectForm role={role} id={id} data={data} onBack={() => setCorrecting(false)} onDone={done}/>
      : signed ? <><Head data={data} onClose={leave}/><NoteView note={data.note}/><div className="pf-actions"><button type="button" className="pf-cancel" onClick={() => setCorrecting(true)}>Correct this note</button><button type="button" className="admin-primary" onClick={leave}>Close</button></div></>
      : <NoteForm key={round} role={role} id={id} data={data} canMeasure={canMeasure && data.patient_id} onMeasure={() => setMeasuring(true)} onLeave={leave} onSigned={done} onReload={reload}/>}
  </div></div>
    {measuring && <MeasureSheet role={role} patientId={data.patient_id} patientName={data.patient_name} start="measure" onClose={() => setMeasuring(false)} onChanged={onChanged}/>}</>
}

export function NotesToFinish({ todo, showTherapist, onOpen, onClose }) {
  return <div className="pf-backdrop no-print"><div className="pf-modal" role="dialog" aria-modal="true" aria-label="Notes to finish">
    <button type="button" className="pf-close" onClick={onClose} aria-label="Close"><X size={18}/></button>
    <h2>Notes to finish</h2>
    {todo.length ? <ul className="vn-list">{todo.map(x => <li key={x.id}><button type="button" onClick={() => onOpen(x.id)}><span><strong>{x.patient_name}</strong><small>{fmtDay(x.scheduled_start)}, {fmtClock(x.scheduled_start)}{showTherapist && x.therapist ? ` · ${x.therapist}` : ''}</small></span><em>{x.started ? 'Continue' : 'Write'}</em></button></li>)}</ul>
      : <p className="pf-sub">All notes are signed.</p>}
  </div></div>
}

function NoteList({ role, patientId, reloadKey, onOpen }) {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let open = true
    call('patient_notes', { p_role: role, p_patient_id: patientId }).then(({ data, error: failed }) => { if (open) { setError(failed || ''); if (data) setItems(data) } })
    return () => { open = false }
  }, [role, patientId, reloadKey])
  if (error) return <Problem>{error}</Problem>
  if (!items) return <p className="as-by">Loading…</p>
  if (!items.length) return <p className="as-by">No visit notes yet. The note opens from a visit that has started.</p>
  return items.map((x, i) => <details key={x.appointment_id} className="vn-item" open={i === 0 || undefined}>
    <summary><strong>{fmtDay(x.scheduled_start)}</strong> <span>{x.answers.given || 'Treatment not written yet'}</span>{!x.signed_at && <em>Not signed</em>}</summary>
    <NoteView note={x}/>
    {x.mine && <button type="button" className="admin-mini" onClick={() => onOpen(x.appointment_id)}>{x.signed_at ? 'Correct this note' : 'Continue note'}</button>}
  </details>)
}

// The section in the owner's patient page.
export const NotesCard = props => <section className="as-card vn-card no-print" aria-label="Visit notes"><header><h3>Visit notes</h3></header><NoteList {...props}/></section>

export const PatientNotesSheet = ({ patientName, onClose, ...props }) => <div className="pf-backdrop no-print"><div className="pf-modal as-modal vn-modal" role="dialog" aria-modal="true" aria-label={`Visit notes of ${patientName}`}>
  <button type="button" className="pf-close" onClick={onClose} aria-label="Close"><X size={18}/></button><h2>{patientName}</h2><p className="pf-sub">Visit notes</p><NoteList {...props}/>
  <div className="pf-actions"><button type="button" className="admin-primary" onClick={onClose}>Close</button></div></div></div>

export const NoteIcon = NotebookPen
