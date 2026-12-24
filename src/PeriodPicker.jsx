import { ChevronLeft, ChevronRight } from 'lucide-react'
import { movePeriod, periodLabels, periodRange, periodTitle } from './lib/attendance'

export default function PeriodPicker({ kind, date, onChange }) {
  const isLast = periodRange(kind, date)[1] > new Date()
  return <div className="period">
    <div className="period-kinds" role="group" aria-label="Show">{Object.entries(periodLabels).map(([key, label]) => <button key={key} type="button" aria-pressed={kind === key} onClick={() => onChange(key, kind === key ? date : new Date())}>{label}</button>)}</div>
    <div className="period-move">
      <button type="button" aria-label={`Previous ${kind}`} onClick={() => onChange(kind, movePeriod(kind, date, -1))}><ChevronLeft size={20}/></button>
      <strong aria-live="polite">{periodTitle(kind, date)}</strong>
      <button type="button" aria-label={`Next ${kind}`} disabled={isLast} onClick={() => onChange(kind, movePeriod(kind, date, 1))}><ChevronRight size={20}/></button>
    </div>
  </div>
}
