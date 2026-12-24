import { toDateInput } from './dates'
import { diagnosisGroups } from './treatments'

export const periods = { d30: 'Last 30 days', m3: 'Last 3 months', m6: 'Last 6 months', y1: 'Last 1 year', custom: 'Choose dates' }

// First and last day, both included. The last day is today.
export function periodDays(kind, today = new Date()) {
  const y = today.getFullYear(), m = today.getMonth(), d = today.getDate()
  if (kind === 'd30') return [toDateInput(new Date(y, m, d - 29)), toDateInput(today)]
  const months = { m3: 3, m6: 6, y1: 12 }[kind]
  const lastDay = new Date(y, m - months + 1, 0).getDate() // 31 August minus 6 months is the end of February
  return [toDateInput(new Date(y, m - months, Math.min(d, lastDay) + 1)), toDateInput(today)]
}

// A diagnosis filter is one name, or 'area:' and a body area from the treatment list, which means all its diagnoses.
const areaKey = 'area:'
export const areasWith = names => diagnosisGroups.filter(group => group.items.some(item => names.includes(item.name))).map(group => ({ value: areaKey + group.label, label: group.label }))
export const diagnosesIn = value => !value ? null
  : value.startsWith(areaKey) ? diagnosisGroups.find(group => areaKey + group.label === value).items.map(item => item.name) : [value]
export const diagnosisLabel = value => value.startsWith(areaKey) ? value.slice(areaKey.length) : value

export const fmtDate = value => new Date(`${value}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
export const fmtMonth = value => new Date(`${value}-01T00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// A cell that starts with one of these signs would run as a formula in Excel.
const csvCell = value => `"${String(value ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`
export const toCsv = rows => '\ufeff' + rows.map(row => row.map(csvCell).join(',')).join('\r\n')
export function downloadCsv(name, rows) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url; link.download = name; link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
