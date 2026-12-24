const pad = n => String(n).padStart(2, '0')
export const toDateInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const toTimeInput = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`
export const durationOptions = [30, 45, 60, 90, 120]
export const dayStart = (offset = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset) }
export const fmtDay = v => new Date(v).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
export const fmtClock = v => new Date(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
export const fmtDate = v => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
// Calendar periods: the week is Monday to Sunday, and the month is the 1st to the last day.
export const calendarPeriods = { today: 'Today', tomorrow: 'Tomorrow', week: 'This week', month: 'This month', nextMonth: 'Next month', lastMonth: 'Last month' }
export const calendarRange = key => {
  const today = dayStart(), y = today.getFullYear(), m = today.getMonth(), monday = -((today.getDay() + 6) % 7)
  return { today: [today, dayStart(1)], tomorrow: [dayStart(1), dayStart(2)], week: [dayStart(monday), dayStart(monday + 7)], month: [new Date(y, m, 1), new Date(y, m + 1, 1)], nextMonth: [new Date(y, m + 1, 1), new Date(y, m + 2, 1)], lastMonth: [new Date(y, m - 1, 1), new Date(y, m, 1)] }[key]
}
