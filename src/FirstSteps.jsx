import { Check } from 'lucide-react'

// Shown on the dashboard of a new account until every step is done.
export default function FirstSteps({ solo, fee, team, booked, onFee, onTeam, onBook }) {
  const steps = [
    { done: fee, title: 'Set your usual session fee', text: 'It is filled in for every new patient. You can change it for any patient.', button: 'Set fee', go: onFee },
    ...(solo ? [] : [{ done: team, title: 'Add your team', text: 'Reception and therapists get their own login. You decide what each one can see.', button: 'Add team', go: onTeam }]),
    { done: booked, title: 'Book your first patient', text: 'Name, phone, problem and time. That is enough to start.', button: 'New booking', go: onBook }
  ]
  const next = steps.findIndex(x => !x.done)
  if (next < 0) return null
  return <section className="first-steps" aria-labelledby="first-steps"><h2 id="first-steps">{solo ? 'Two things and you are ready' : 'Three things and your clinic is ready'}</h2>
    <ol>{steps.map((x, i) => <li key={x.title} className={x.done ? 'is-done' : i === next ? 'is-next' : ''}><span className="step-dot" aria-hidden="true">{x.done ? <Check size={18}/> : i + 1}</span>
      <div><strong>{x.title}</strong><p>{x.done ? 'Done' : x.text}</p></div>{!x.done && <button type="button" className={i === next ? 'admin-mini primary' : 'admin-mini'} onClick={x.go}>{x.button}</button>}</li>)}</ol></section>
}
