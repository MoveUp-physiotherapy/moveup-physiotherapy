import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CalendarClock } from 'lucide-react'
import { Sheet, useSave } from './BillingForms'
import { supabase } from './lib/supabase'
import { fmtDate, toDateInput } from './lib/dates'

// Courses of treatment. Each new problem of a patient has its own assessment, sessions, measurements and result.
// The rules are in supabase/migrations/20270101090000_courses_of_treatment.sql.
const date = day => fmtDate(`${day}T00:00`)
const sessions = n => `${n} ${n === 1 ? 'session' : 'sessions'}`
export const resultLabels = { goals_met: 'Goals reached', better: 'Better, goals not fully reached', same: 'No change', worse: 'Worse', referred: 'Sent to a doctor' }
export const ReviewDue = ({ on }) => on ? <p className="assess-first"><CalendarClock size={16}/> Assess again. It was planned for {date(on)}</p> : null

// A course without a name takes its diagnosis, or the name of the course before it.
export function courseTitle(courses, i) {
  const c = courses[i]
  return c.problem || c.diagnosis || (!c.new_problem && courses[i + 1] ? courseTitle(courses, i + 1) : 'Treatment')
}
// What a running course is for the form: an existing one, or the one that nobody has written down yet.
const formCourse = (courses, c) => ({ ...c, problem: c.problem || '', title: courseTitle(courses, courses.indexOf(c)) })

// course: the one to correct. Without it, a new course starts. only: 'new' when it is already clear that the problem is new.
export function CourseForm({ role, patient, course, only, onClose, onSaved }) {
  const { busy, error, setError, save } = useSave(onSaved)
  const [start, setStart] = useState(course ? 'first' : only || '')
  const [form, setForm] = useState({ problem: course?.problem || '', from: course?.starts_on || toDateInput(new Date()), planned: String(course?.planned ?? ''), review: course?.review_on || '' })
  const set = key => event => { setError(''); setForm(current => ({ ...current, [key]: event.target.value })) }
  const isNew = start === 'new' || course?.new_problem
  const submit = () => start ? save('save_course', { p_role: role, p_patient_id: patient.id, p_id: course?.id || null, p_start: start, p_problem: form.problem, p_starts_on: form.from, p_planned: form.planned === '' ? null : Number(form.planned), p_review_on: form.review || null },
    course ? '✓ Course saved.' : isNew ? `✓ New course started. Now assess ${patient.full_name} for it.` : '✓ New course started.') : setError('Choose what the new course is for.')
  return <Sheet title={course ? 'Course of treatment' : 'New course of treatment'} intro={patient.full_name} onClose={onClose} busy={busy} error={error} submitLabel={course ? 'Save' : 'Start course'} onSubmit={submit}>
    <div className="pf-grid">
      {!course && !only && <div className="pf-wide"><div className="side-pick" role="group" aria-label="What is the new course for?">{[['new', 'A new problem'], ['more', 'More sessions, same problem']].map(([key, text]) => <button key={key} type="button" aria-pressed={start === key} className={start === key ? 'weekday-chip selected' : 'weekday-chip'} onClick={() => { setError(''); setStart(key) }}>{text}</button>)}</div></div>}
      {start && <><label className="pf-wide">{isNew ? 'The new problem' : 'Problem (optional)'}<input required={!!isNew} minLength={2} maxLength={120} value={form.problem} onChange={set('problem')} placeholder={isNew ? 'For example: Right shoulder pain' : course?.title}/></label>
        <label>First day of this course<input required type="date" max={isNew ? toDateInput(new Date()) : undefined} value={form.from} onChange={set('from')}/></label>
        <label>Assess again on (optional)<input type="date" min={form.from} value={form.review} onChange={set('review')}/></label>
        {role === 'owner' && <label>Sessions planned (optional)<input type="number" min="1" max="500" step="1" inputMode="numeric" value={form.planned} onChange={set('planned')}/></label>}</>}
    </div>
    {start === 'new' && <p className="pf-sub">Treatment opens after the assessment of this problem. The earlier problem stays in the records.</p>}
    {course?.id && role === 'owner' && <button type="button" className="linklike plan-remove" disabled={busy} onClick={() => save('delete_session_plan', { p_id: course.id }, '✓ Course removed. The completed sessions stay.')}>Remove this course</button>}
  </Sheet>
}

export const ResultFields = ({ result, note, onResult, onNote }) => <div className="pf-grid">
  <label className="pf-wide">Result of the treatment<select required value={result} onChange={e => onResult(e.target.value)}><option value="">Choose one</option>{Object.entries(resultLabels).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
  <label className="pf-wide">Note (optional)<textarea rows={2} maxLength={1000} value={note} onChange={e => onNote(e.target.value)} placeholder="What the patient can do now, and advice for home"/></label></div>

function ResultForm({ role, end, onClose, onSaved }) {
  const { busy, error, save } = useSave(onSaved)
  const [result, setResult] = useState(end.result || '')
  const [note, setNote] = useState(end.note || '')
  return <Sheet title="Result of the treatment" intro={`Ended on ${date(end.on)}`} onClose={onClose} busy={busy} error={error} submitLabel="Save" onSubmit={() => save('save_course_result', { p_role: role, p_stop_id: end.id, p_result: result, p_note: note }, '✓ Result saved.')}>
    <ResultFields result={result} note={note} onResult={setResult} onNote={setNote}/></Sheet>
}

function Ended({ course, onResult }) {
  const { end } = course
  if (!end) return course.next_on ? <p>Ended when the next course started</p> : null
  return <p>{end.kind === 'completed' ? 'Completed' : 'Stopped'} on {date(end.on)}{end.kind === 'stopped' && `: ${end.reason}`}{end.result && <> · <strong>{resultLabels[end.result]}</strong></>}{end.note && <><br/>{end.note}</>}{' '}
    <button type="button" className="linklike" onClick={() => onResult(end)}>{end.result ? 'Change the result' : 'Write the result'}</button></p>
}
const facts = c => [`From ${date(c.starts_on)}`, c.planned ? `${c.done} of ${c.planned} sessions` : sessions(c.done), c.therapists.join(', ')].filter(Boolean).join(' · ')

// The section in the owner's patient page, and the top of the therapist's assessment window.
// onChanged gets the sentence for the notice.
export function CoursePart({ role, patient, reloadKey, due, onChanged }) {
  const [courses, setCourses] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const reload = useCallback(async () => {
    const { data, error: failed } = await supabase.rpc('patient_courses', { p_role: role, p_patient_id: patient.id })
    setError(failed?.message || ''); if (data) setCourses(data)
  }, [role, patient.id])
  useEffect(() => { reload() }, [reload, reloadKey])
  const saved = async text => { setOpen(null); await reload(); onChanged?.(text) }
  const now = courses?.[0], older = courses?.slice(1) || []
  return <section className="as-card cs-card no-print" aria-label="Course of treatment">
    <header><div><h3>{now ? courseTitle(courses, 0) : 'Course of treatment'}</h3>{now && <p>{facts(now)}</p>}</div>
      {now && <div className="appt-actions"><button type="button" className="admin-mini" onClick={() => setOpen({ course: formCourse(courses, now) })}>Edit course</button><button type="button" className="admin-mini" onClick={() => setOpen({})}>New course</button></div>}</header>
    {error && <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div>}
    {now && <div className="cs-body">{now.goal && <p>Goal: {now.goal}</p>}{due ? <ReviewDue on={due}/> : now.review_on && !now.end && <p>Assess again on {date(now.review_on)}</p>}<Ended course={now} onResult={end => setOpen({ end })}/></div>}
    {older.length > 0 && <details className="as-older"><summary>Earlier courses ({older.length})</summary><ul className="cs-list">{older.map((c, i) => <li key={c.no}><strong>{courseTitle(courses, i + 1)}</strong><p>{facts(c)}</p><Ended course={c} onResult={end => setOpen({ end })}/></li>)}</ul></details>}
    {open && (open.end ? <ResultForm role={role} end={open.end} onClose={() => setOpen(null)} onSaved={saved}/> : <CourseForm role={role} patient={patient} {...open} onClose={() => setOpen(null)} onSaved={saved}/>)}
  </section>
}
