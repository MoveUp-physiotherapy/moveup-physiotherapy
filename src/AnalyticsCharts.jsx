import { useEffect, useRef, useState } from 'react'
import { fmtMonth } from './lib/analytics'

const SHORT = 8

// A table with a bar under each name. The bar shows the first number column.
export function BarTable({ title, first, rows, columns, note, empty, onPick, format = {} }) {
  const [all, setAll] = useState(false)
  const [key] = columns[0], most = Math.max(1, ...rows.map(row => row[key]))
  const shown = all ? rows : rows.slice(0, SHORT)
  return <section className="analytics-card">
    <h2>{title}</h2>
    {rows.length ? <table className="bar-table"><thead><tr><th scope="col">{first}</th>{columns.map(([name, label]) => <th key={name} scope="col">{label}</th>)}</tr></thead>
      <tbody>{shown.map(row => <tr key={row.id || row.name}><th scope="row">{onPick ? <button type="button" onClick={() => onPick(row.name)} title={`Show only ${row.name}`}>{row.name}</button> : row.name}
        <i aria-hidden="true"><b style={{ width: `${row[key] / most * 100}%` }}/></i></th>
        {columns.map(([name]) => <td key={name}>{format[name] ? format[name](row[name]) : row[name]}</td>)}</tr>)}</tbody></table> : <p className="analytics-note">{empty}</p>}
    {rows.length > SHORT && <button type="button" className="admin-mini" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    {note && rows.length > 0 && <p className="analytics-note">{note}</p>}
  </section>
}

export function MonthChart({ months }) {
  const [key, setKey] = useState('patients')
  const scroller = useRef(null)
  const most = Math.max(1, ...months.map(month => month[key]))
  useEffect(() => { scroller.current.scrollLeft = scroller.current.scrollWidth }, [months]) // the latest months first
  return <section className="analytics-card">
    <div className="analytics-card-head"><h2>Month by month</h2><div className="period-kinds" role="group" aria-label="Show">{[['patients', 'Patients'], ['sessions', 'Sessions']].map(([name, label]) => <button key={name} type="button" aria-pressed={key === name} onClick={() => setKey(name)}>{label}</button>)}</div></div>
    <div className="month-chart" ref={scroller} tabIndex={0} role="group" aria-label={`${key === 'patients' ? 'Patients' : 'Sessions'} in each month`}><ol>{months.map(month => <li key={month.month} title={`${fmtMonth(month.month)}: ${month.patients} patients, ${month.sessions} sessions`}>
      <span>{month[key]}</span><i aria-hidden="true" style={{ height: `${month[key] / most * 150}px` }}/><small>{fmtMonth(month.month)}</small></li>)}</ol></div>
    <p className="analytics-note">{key === 'patients' ? 'A patient who came in two months counts in both. ' : ''}The first and last month may be incomplete.</p>
  </section>
}
