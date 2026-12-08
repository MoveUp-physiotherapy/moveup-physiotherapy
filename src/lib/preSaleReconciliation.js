export function dateKeyInTimezone(value, timeZone = 'Asia/Kolkata') {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error('Invalid date value')
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date)
  const part = type => parts.find(item => item.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function zonedDateTimeToUtc(date, time = '00:00', timeZone = 'Asia/Kolkata') {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0)
  const offsetAt = instant => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(instant))
    const part = type => Number(parts.find(item => item.type === type)?.value)
    return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')) - instant
  }
  let instant = wallAsUtc - offsetAt(wallAsUtc)
  instant = wallAsUtc - offsetAt(instant)
  return new Date(instant)
}

export function clinicPeriodRange(period, timeZone = 'Asia/Kolkata', now = new Date()) {
  const [year, month] = dateKeyInTimezone(now, timeZone).split('-').map(Number)
  if (period === 'all') return [new Date(0), new Date(8640000000000000)]
  let startYear = year, startMonth = month
  if (period === 'last') startMonth -= 1
  if (period === 'year') startMonth = 1
  if (startMonth < 1) { startYear -= 1; startMonth = 12 }
  const fromDate = `${startYear}-${String(startMonth).padStart(2, '0')}-01`
  const endYear = period === 'year' ? year + 1 : (startMonth === 12 ? startYear + 1 : startYear)
  const endMonth = period === 'year' ? 1 : (startMonth === 12 ? 1 : startMonth + 1)
  const toDate = `${endYear}-${String(endMonth).padStart(2, '0')}-01`
  return [zonedDateTimeToUtc(fromDate, '00:00', timeZone), zonedDateTimeToUtc(toDate, '00:00', timeZone)]
}

export function reportDateRange(fromDate, toDate, timeZone = 'Asia/Kolkata') {
  const [year, month, day] = toDate.split('-').map(Number)
  const nextDay = new Date(Date.UTC(year, month - 1, day + 1))
  const nextDate = `${nextDay.getUTCFullYear()}-${String(nextDay.getUTCMonth() + 1).padStart(2, '0')}-${String(nextDay.getUTCDate()).padStart(2, '0')}`
  return [zonedDateTimeToUtc(fromDate, '00:00', timeZone), zonedDateTimeToUtc(nextDate, '00:00', timeZone)]
}

export const isChargedBillingStatus = status => status === 'unbilled' || status === 'billed'
export function sumChargedSessions(rows) {
  return rows.filter(row => isChargedBillingStatus(row.billing_status))
    .reduce((sum, row) => sum + Number(row.session_charge || 0), 0)
}

export function buildScheduledOccurrences(schedule, month, existingAppointments = [], leaveRows = [], options = {}) {
  if (!month || !Array.isArray(schedule.weekdays) || !schedule.weekdays.length) return []
  const timeZone = options.timeZone || 'Asia/Kolkata'
  const today = options.today || dateKeyInTimezone(options.now || new Date(), timeZone)
  const now = options.now ? new Date(options.now).getTime() : Date.now()
  const [year, monthNumber] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const startsOn = String(schedule.starts_on || today).slice(0, 10)
  const [hours, minutes] = String(schedule.visit_time || '').slice(0, 5).split(':').map(Number)
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error('Choose an appointment time before generating visits.')
  }
  const allowedDays = new Set(schedule.weekdays.map(Number))
  const occupiedDates = new Set(existingAppointments.map(item => dateKeyInTimezone(item.scheduled_start, timeZone)))
  const leaveDates = new Set(leaveRows.map(item => String(item.leave_date).slice(0, 10)))
  const rows = []
  for (let day = 1; day <= lastDay; day++) {
    const date = new Date(Date.UTC(year, monthNumber - 1, day))
    const dateKey = `${year}-${String(monthNumber).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    if (!allowedDays.has(date.getUTCDay()) || dateKey < startsOn || dateKey < today) continue
    if (occupiedDates.has(dateKey) || leaveDates.has(dateKey)) continue
    const start = zonedDateTimeToUtc(dateKey, `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`, timeZone)
    if (start.getTime() < now) continue
    const end = new Date(start.getTime() + Number(schedule.duration_minutes || 60) * 60000)
    rows.push({
      visit_schedule_id: schedule.id, patient_id: schedule.patient_id,
      therapist_id: schedule.therapist_id || null,
      scheduled_start: start.toISOString(), scheduled_end: end.toISOString(),
      visit_address: schedule.visit_address, service_type: schedule.service_type, status: 'confirmed'
    })
  }
  return rows
}
