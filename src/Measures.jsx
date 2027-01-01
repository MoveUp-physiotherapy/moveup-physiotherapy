import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ChevronDown, Ruler, X } from 'lucide-react'
import ReasonDialog from './ReasonDialog'
import { supabase } from './lib/supabase'
import { fmtClock, fmtDate } from './lib/dates'
import { allMeasures, byOrder, changeText, groups, measureLines, numberIn, sideText, withUnit } from './lib/measures'
import './measures.css'

export const MeasureIcon = Ruler
const shortDate = v => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
async function call(name, args) {
  try { const { data, error } = await supabase.rpc(name, args); return error ? { error: error.code ? error.message : 'No internet. Try again when you are connected.' } : { data } }
  catch { return { error: 'No internet. Try again when you are connected.' } }
}
function useMeasures(role, patientId, reloadKey) {
  const [data, setData] = useState(null)
  const [all, setAll] = useState(false) // also the values of earlier problems
  const [error, setError] = useState('')
  const reload = useCallback(async () => {
    const { data: found, error: failed } = await call('patient_measures', { p_role: role, p_patient_id: patientId })
    setError(failed || ''); if (found) setData(found)
  }, [role, patientId])
  useEffect(() => { reload() }, [reload, reloadKey])
  const lines = useMemo(() => data && measureLines(data, all ? null : data.since), [data, all])
  const earlier = useMemo(() => !!data?.since && measureLines(data).some(x => new Date(x.values[0].at) < new Date(data.since)), [data])
  return { lines, error, reload, more: earlier && <button type="button" className="linklike ms-more" onClick={() => setAll(!all)}>{all ? 'Show only this problem' : 'Show the earlier problem too'}</button> }
}
const Problem = ({ children }) => children ? <div className="admin-error" role="alert"><AlertCircle size={16}/>{children}</div> : null

// ---------------------------------------------------------------------------
// Graphs: one line, one colour, days in their true distance
// ---------------------------------------------------------------------------

function points(values, w, h, pad) {
  const t = values.map(x => +new Date(x.at)), v = values.map(x => x.value), t0 = Math.min(...t), t1 = Math.max(...t), low = Math.min(...v), high = Math.max(...v)
  return { low, high, list: values.map((x, i) => [t1 === t0 ? pad.l + i * (w - pad.l - pad.r) / Math.max(1, values.length - 1) : pad.l + (t[i] - t0) / (t1 - t0) * (w - pad.l - pad.r), high === low ? (pad.t + h - pad.b) / 2 : pad.t + (high - v[i]) / (high - low) * (h - pad.t - pad.b)]) }
}
function Spark({ values }) {
  const { list } = points(values, 110, 34, { l: 6, r: 6, t: 6, b: 6 }), [x, y] = list.at(-1)
  return <svg className="ms-spark" viewBox="0 0 110 34" aria-hidden="true"><polyline points={list.map(p => p.join()).join(' ')}/><circle cx={x} cy={y} r="4"/></svg>
}
function Graph({ line }) {
  const box = useRef(null)
  const [w, setW] = useState(0)
  const [on, setOn] = useState(null)
  useEffect(() => { const see = new ResizeObserver(([x]) => setW(Math.floor(x.contentRect.width))); see.observe(box.current); return () => see.disconnect() }, [])
  const { values, def } = line, h = 150, pad = { l: 46, r: 24, t: 14, b: 28 }, { low, high, list } = points(values, w || 300, h, pad)
  const shown = values[on ?? values.length - 1]
  return <div className="ms-graph" ref={box}>
    <p aria-live="polite"><strong>{withUnit(def, shown.value)}</strong> on {fmtDate(shown.at)}</p>
    {w > 0 && <svg width={w} height={h} role="img" aria-label={`${def.name} from ${withUnit(def, values[0].value)} to ${withUnit(def, values.at(-1).value)}. The values are in the list below.`} onPointerLeave={() => setOn(null)}
      onPointerMove={e => { const x = e.clientX - e.currentTarget.getBoundingClientRect().left; setOn(list.reduce((best, p, i) => Math.abs(p[0] - x) < Math.abs(list[best][0] - x) ? i : best, 0)) }}>
      {(low === high ? [[low, (pad.t + h - pad.b) / 2]] : [[high, pad.t], [low, h - pad.b]]).map(([v, y]) => <g key={v}><line x1={pad.l} x2={w - pad.r} y1={y} y2={y}/><text x={pad.l - 8} y={y + 5} textAnchor="end">{v}</text></g>)}
      <text x={pad.l} y={h - 6}>{shortDate(values[0].at)}</text><text x={w - pad.r} y={h - 6} textAnchor="end">{shortDate(values.at(-1).at)}</text>
      <polyline points={list.map(p => p.join()).join(' ')}/>
      {list.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={i === (on ?? list.length - 1) ? 6 : 4}/>)}</svg>}
  </div>
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function Line({ line, onRemove }) {
  const { def, values, side } = line, first = values[0], last = values.at(-1), many = values.length > 1
  return <details className="ms-line"><summary>
    <span className="ms-name"><strong>{def.name}</strong>{side && <small>{sideText(side)}</small>}</span>
    {many ? <><span className="ms-from">{withUnit(def, first.value)}<small>{shortDate(first.at)}</small></span><Spark values={values}/></> : <span className="ms-once">Measured once</span>}
    <span className="ms-now">{withUnit(def, last.value)}<small>{shortDate(last.at)}</small></span>
    <span className="ms-change">{many && changeText(line)}{many && def.less && <small>less is better</small>}</span><ChevronDown size={18} aria-hidden="true"/></summary>
    {many && <Graph line={line}/>}
    <table className="as-table"><thead><tr><th>Date</th><th>Value</th><th>From</th><th/></tr></thead><tbody>{[...values].reverse().map((x, i) => <tr key={x.id || `${x.at} ${i}`}>
      <td>{fmtDate(x.at)}, {fmtClock(x.at)}</td><td><strong>{withUnit(def, x.value)}</strong></td><td>{x.from}{x.by && `, ${x.by}`}</td>
      <td>{x.mine && <button type="button" className="linklike" onClick={() => onRemove({ ...x, def })}>Wrong value</button>}</td></tr>)}</tbody></table>
    <p className="ms-how">{def.method}</p>
  </details>
}

function MeasureList({ role, lines, onChanged }) {
  const [wrong, setWrong] = useState(null)
  const again = lines.filter(x => x.values.length > 1), once = lines.filter(x => x.values.length === 1)
  const list = all => <div className="ms-list">{all.map(line => <Line key={line.id} line={line} onRemove={setWrong}/>)}</div>
  return <>{again.length > 0 && list(again)}
    {once.length > 0 && (again.length ? <details className="as-older"><summary>Measured only once ({once.length})</summary>{list(once)}</details> : list(once))}
    {wrong && <ReasonDialog kind="wrong_measure" subtitle={`${wrong.def.name}${wrong.side ? `, ${sideText(wrong.side).toLowerCase()}` : ''}: ${withUnit(wrong.def, wrong.value)} on ${fmtDate(wrong.at)}`} onClose={() => setWrong(null)}
      onSubmit={async reason => { const { error } = await call('remove_measure', { p_role: role, p_id: wrong.id, p_reason: reason }); if (error) throw new Error(error); onChanged() }}/>}</>
}

// ---------------------------------------------------------------------------
// Measuring
// ---------------------------------------------------------------------------

function MeasureForm({ role, patientId, patientName, lines, onBack, onSaved }) {
  const [keys, setKeys] = useState(() => { const known = [...new Set(lines.map(x => x.key))]; return known.length ? known : ['pain'] })
  const [values, setValues] = useState({})
  const [error, setError] = useState('')
  const [wrong, setWrong] = useState('')
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false) // closing with values that are not saved
  const setId = useRef(crypto.randomUUID())
  const last = new Map(lines.map(x => [x.id, x.values.at(-1)])), filled = Object.entries(values).filter(([, v]) => v.trim())
  const shown = [...keys].sort(byOrder).map(key => allMeasures.get(key))
  function add(event) {
    const item = groups.flatMap(x => x.items).find(x => x.key === event.target.value)
    if (item) { setKeys(old => [...new Set([...old, ...item.list.map(x => x.key)])]); setTimeout(() => document.querySelector(`.ms-form [data-key="${CSS.escape(item.list[0].key)}"] input`)?.focus()) }
  }
  const leave = () => { if (filled.length && !asked) { setAsked(true); setError('These values are not saved. Press Close again to leave without them.') } else onBack() }
  async function submit(event) {
    event.preventDefault()
    if (!filled.length) { setError('Write at least one value.'); return }
    const items = []
    for (const [id, text] of filled) {
      const [key, side] = id.split('|'), def = allMeasures.get(key), n = numberIn(text.replace(',', '.'), def)
      if (n == null) { setWrong(id); setError(`${def.name}: write a number from ${def.low} to ${def.high}.`); return }
      items.push({ key, name: def.name, area: def.area || null, side: side || null, method: def.method, value: String(n) })
    }
    setBusy(true); setError('')
    const { error: failed } = await call('save_measures', { p_role: role, p_patient_id: patientId, p_set_id: setId.current, p_items: items })
    setBusy(false)
    if (failed) setError(failed); else onSaved()
  }
  const input = (def, side) => { const id = `${def.key}|${side || ''}`, before = last.get(id)
    return <label key={id}><span>{side ? sideText(side) : 'Now'}{before && <small> last {withUnit(def, before.value)}</small>}</span>
      <input inputMode={def.low < 0 ? 'text' : 'decimal'} maxLength={7} aria-invalid={wrong === id || undefined} aria-label={`${def.name}${side ? `, ${side}` : ''}`} value={values[id] || ''} onChange={e => { setError(''); setWrong(''); setAsked(false); setValues(old => ({ ...old, [id]: e.target.value })) }}/></label> }
  return <form className="as-form ms-form" onSubmit={submit}>
    <button type="button" className="pf-close" onClick={leave} disabled={busy} aria-label="Close"><X size={18}/></button>
    <h2>Measure {patientName}</h2><p className="pf-sub">Fill only what you measure today. Leave the others empty.</p>
    <div className="ms-inputs">{shown.map(def => <fieldset key={def.key} data-key={def.key}><legend>{def.name} <small>{{ '°': 'degrees', '/10': '0 to 10', '/5': '0 to 5', ' s': 'seconds', ' m': 'metres' }[def.unit] || def.unit.trim().replace('/', 'out of ')}</small></legend>
      <div>{def.sides ? ['right', 'left'].map(side => input(def, side)) : input(def)}</div></fieldset>)}</div>
    <label className="ms-add"><span>Add a measure</span><select value="" onChange={add}><option value="">Choose one</option>{groups.map(x => <optgroup key={x.label} label={x.label}>{x.items.filter(item => item.list.some(def => !keys.includes(def.key))).map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</optgroup>)}</select></label>
    <Problem>{error}</Problem>
    <div className="pf-actions"><button type="button" className="pf-cancel" onClick={leave} disabled={busy}>Close</button><button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : filled.length ? `Save ${filled.length} ${filled.length === 1 ? 'value' : 'values'}` : 'Save'}</button></div>
  </form>
}

// The window. start 'measure' opens the form at once.
export function MeasureSheet({ role, patientId, patientName, start = '', onClose, onChanged }) {
  const { lines, error, reload, more } = useMeasures(role, patientId)
  const [form, setForm] = useState(start === 'measure')
  const box = useRef(null)
  useEffect(() => { box.current?.scrollTo(0, 0) }, [form])
  const changed = () => { reload(); onChanged?.() }
  return <div className="pf-backdrop no-print"><div ref={box} className="pf-modal as-modal ms-modal" role="dialog" aria-modal="true" aria-label={`Measurements of ${patientName}`}>
    {lines && form ? <MeasureForm role={role} patientId={patientId} patientName={patientName} lines={lines} onBack={() => start === 'measure' ? onClose() : setForm(false)} onSaved={() => { changed(); setForm(false) }}/>
      : <><button type="button" className="pf-close" onClick={onClose} aria-label="Close"><X size={18}/></button><h2>{patientName}</h2><p className="pf-sub">{lines || error ? 'Measurements' : 'Loading…'}</p><Problem>{error}</Problem>
        {lines && (lines.length ? <MeasureList role={role} lines={lines} onChanged={changed}/> : <p className="as-by">Nothing is measured yet.</p>)}{more}
        <div className="pf-actions"><button type="button" className="pf-cancel" onClick={onClose}>Close</button>{lines && <button type="button" className="admin-primary" onClick={() => setForm(true)}>{lines.length ? 'Measure again' : 'Measure'}</button>}</div></>}
  </div></div>
}

// The section in the owner's patient page.
export function MeasuresCard({ role, patientId, patientName, reloadKey }) {
  const { lines, error, reload, more } = useMeasures(role, patientId, reloadKey)
  const [open, setOpen] = useState(false)
  return <section className="as-card ms-card no-print" aria-label="Measurements"><header><h3>Measurements</h3>
    {lines && <button type="button" className="admin-mini" onClick={() => setOpen(true)}>{lines.length ? 'Measure again' : 'Measure'}</button>}</header>
    <Problem>{error}</Problem>{lines && (lines.length ? <MeasureList role={role} lines={lines} onChanged={reload}/> : <p className="as-by">Nothing is measured yet.</p>)}{more}
    {open && <MeasureSheet role={role} patientId={patientId} patientName={patientName} start="measure" onClose={() => setOpen(false)} onChanged={reload}/>}
  </section>
}
