const parseDateKey = value => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''))
  if (!match) throw new Error('Dates must use YYYY-MM-DD format')
  const [, yearText, monthText, dayText] = match
  const year = Number(yearText), month = Number(monthText), day = Number(dayText)
  const timestamp = Date.UTC(year, month - 1, day)
  if (new Date(timestamp).toISOString().slice(0, 10) !== value) throw new Error('Invalid calendar date')
  return timestamp
}

export function getTreatmentDayNumber(previousSessionDates, currentVisitDate) {
  const current = parseDateKey(currentVisitDate)
  const previous = (previousSessionDates || []).filter(Boolean).map(parseDateKey)
  const firstSession = Math.min(current, ...previous)
  return Math.max(1, Math.floor((current - firstSession) / 86400000) + 1)
}

export function ordinalDay(value) {
  const day = Math.max(1, Math.floor(Number(value) || 1))
  const lastTwo = day % 100
  const suffix = lastTwo >= 11 && lastTwo <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] || 'th')
  return \`\${day}\${suffix}\`
}
