import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { diagnosisGroups, isHandWritten, isListedDiagnosis, joinTreatments, parseTyped, sourcesFor, splitTreatments, suitsDiagnosis, treatmentsFor } from './lib/treatments'

const OTHER = '__other__'

// Diagnosis first, then the treatments that fit it.
// current: the patient's saved diagnosis. value: { diagnosis, fixDiagnosis, treatment }.
export default function TreatmentPicker({ current = '', value, onChange, showDiagnosis = true }) {
  const { diagnosis, fixDiagnosis, treatment } = value
  const sources = sourcesFor(diagnosis)
  const [typing, setTyping] = useState(false)
  const [draft, setDraft] = useState(null)
  const other = typing || (!!diagnosis && !isListedDiagnosis(diagnosis))
  const selected = splitTreatments(treatment)
  const options = treatmentsFor(other ? diagnosis || OTHER : diagnosis)
  // Text from older visits, such as "Sports physiotherapy", stays visible until staff untick it.
  const chips = [...options, ...selected.filter(name => !options.includes(name))]

  function pickDiagnosis(next) {
    onChange({ diagnosis: next, fixDiagnosis: false, treatment: joinTreatments(selected.filter(name => suitsDiagnosis(name, next))) })
  }
  function toggle(name) {
    onChange({ treatment: joinTreatments(chips.filter(chip => chip === name ? !selected.includes(name) : selected.includes(chip))) })
  }
  function addTyped() {
    const known = new Map(chips.map(name => [name.toLowerCase(), name]))
    const names = parseTyped(draft).map(name => known.get(name.toLowerCase()) || name)
    onChange({ treatment: joinTreatments([...new Set([...selected, ...names])]) })
    setDraft(null)
  }
  const handWritten = selected.filter(isHandWritten)

  return <div className="treatment-picker">
    {showDiagnosis && <label>Diagnosis
      <select value={other ? OTHER : diagnosis} onChange={e => { const next = e.target.value; setTyping(next === OTHER); pickDiagnosis(next === OTHER ? '' : next) }}>
        {!current && <option value="">Not assessed yet</option>}
        {diagnosisGroups.map(group => <optgroup key={group.label} label={group.label}>{group.items.map(item => <option key={item.name}>{item.name}</option>)}</optgroup>)}
        <option value={OTHER}>Other diagnosis (type it)</option>
      </select>
    </label>}
    {showDiagnosis && other && <label>Name of the diagnosis
      <input required maxLength={120} value={diagnosis} onChange={e => onChange({ diagnosis: e.target.value })} placeholder="e.g. Trigger finger"/>
    </label>}
    {showDiagnosis && current && diagnosis.trim() && diagnosis.trim() !== current && <fieldset className="treatment-change">
      <legend>The saved diagnosis is “{current}”. Why is it changing?</legend>
      <label><input type="radio" checked={!fixDiagnosis} onChange={() => onChange({ fixDiagnosis: false })}/> New problem. Keep the earlier one in the history.</label>
      <label><input type="radio" checked={!!fixDiagnosis} onChange={() => onChange({ fixDiagnosis: true })}/> The earlier one was wrong. Replace it.</label>
    </fieldset>}
    <div className="treatment-list" role="group" aria-label="Treatment">
      <div className="treatment-head"><span>Treatment <small>Choose one or more</small></span>
        {draft === null && <button type="button" className="treatment-pencil" onClick={() => setDraft('')}><Pencil size={16}/> Write treatment</button>}</div>
      {draft !== null && <div className="treatment-write">
        <input autoFocus aria-label="Write a treatment" maxLength={80} value={draft} placeholder="e.g. Dry needling"
          ref={input => input?.setCustomValidity(draft.trim() ? 'Press Add to keep this treatment, or clear the text.' : '')}
          onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (draft.trim()) addTyped() } }}/>
        <button type="button" className="admin-mini primary" disabled={!draft.trim()} onClick={addTyped}>Add</button>
        <button type="button" className="admin-mini" onClick={() => setDraft(null)}>Cancel</button>
      </div>}
      <div className="treatment-chips">{chips.map(name => <button key={name} type="button" aria-pressed={selected.includes(name)} className={selected.includes(name) ? 'weekday-chip selected' : 'weekday-chip'} onClick={() => toggle(name)}>{name}</button>)}</div>
      {showDiagnosis && !diagnosis && !other && <p>Choose a diagnosis to see its treatments.</p>}
      {showDiagnosis && other && <p>No published source is linked to a typed diagnosis. The therapist decides the treatment.</p>}
      {handWritten.length > 0 && <p>Written by hand: {handWritten.join(', ')}. No published source is linked.</p>}
      {sources.length > 0 && <details>
        <summary>Protocols and evidence for this list</summary>
        <ul>{sources.map(item => <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.label}</a>{item.treatments.length > 0 && `: ${item.treatments.join(', ')}`}</li>)}</ul>
      </details>}
    </div>
  </div>
}
