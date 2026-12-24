const weekdayOptions = [
  { value: 1, short: 'Mon' }, { value: 2, short: 'Tue' }, { value: 3, short: 'Wed' },
  { value: 4, short: 'Thu' }, { value: 5, short: 'Fri' }, { value: 6, short: 'Sat' },
  { value: 0, short: 'Sun' }
]

export default function WeekdayPicker({ value = [], onChange }) {
  const selected = new Set(value.map(Number))
  return <div className="weekday-picker" role="group" aria-label="Appointment weekdays">
    {weekdayOptions.map(day => <button key={day.value} type="button" aria-pressed={selected.has(day.value)}
      className={selected.has(day.value) ? 'weekday-chip selected' : 'weekday-chip'}
      onClick={() => onChange(selected.has(day.value)
        ? [...selected].filter(item => item !== day.value)
        : [...selected, day.value].sort((a,b)=>a-b))}>{day.short}</button>)}
  </div>
}

export function WeekdaySummary({ weekdays }) {
  return weekdayOptions.filter(day => (weekdays || []).map(Number).includes(day.value)).map(day=>day.short).join(', ')
}
