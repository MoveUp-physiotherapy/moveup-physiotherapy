export const DEFAULT_STAFF_PERMISSIONS = Object.freeze({
  manage_patients:false, manage_appointments:false, manage_billing:false,
  manage_clinical:false, manage_exercises:false, view_reports:false,
  manage_staff:false, manage_finance:false
})

export function getPackageUsage(packageRow, sessions = [], today = new Date().toISOString().slice(0, 10)) {
  const used = Number.isFinite(Number(packageRow?.sessions_used))
    ? Number(packageRow.sessions_used)
    : sessions.filter(row => row.patient_package_id === packageRow?.id).length
  const total = Math.max(0, Number(packageRow?.total_sessions || 0))
  const remaining = Math.max(0, total - used)
  const expired = Boolean(packageRow?.valid_until && packageRow.valid_until < today)
  const active = packageRow?.status === 'active' && remaining > 0 && !expired
  return { used, total, remaining, expired, available: active }
}

export function calculateInvoiceTotals(lines = [], taxRate = 0) {
  const items = lines
    .filter(row => String(row.description || '').trim() && row.quantity !== '' && row.rate !== '')
    .map(row => ({
      description: String(row.description).trim(),
      quantity: Number(row.quantity),
      rate: Number(row.rate)
    }))
    .filter(row => Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.rate) && row.rate >= 0)
  const subtotal = items.reduce((sum, row) => sum + row.quantity * row.rate, 0)
  const rate = Math.min(100, Math.max(0, Number(taxRate) || 0))
  const taxAmount = subtotal * rate / 100
  return { items, subtotal, taxRate: rate, taxAmount, total: subtotal + taxAmount }
}

export function summarizeCashflow({ payments = [], expenses = [], payouts = [], sessions = [] } = {}) {
  const collected = payments
    .filter(row => row.status === 'completed')
    .reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const operatingExpenses = expenses
    .filter(row => !['Therapist fee', 'Consultant fee', 'Staff salary'].includes(row.category))
    .reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const paidPayouts = payouts
    .filter(row => row.status === 'paid')
    .reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const pendingPayouts = payouts
    .filter(row => row.status === 'pending')
    .reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const sessionCharges = sessions
    .filter(row => row.billing_status === 'unbilled' || row.billing_status === 'billed')
    .reduce((sum, row) => sum + Number(row.session_charge || 0), 0)
  return {
    collected,
    operatingExpenses,
    paidPayouts,
    pendingPayouts,
    sessionCharges,
    completedVisits: sessions.length,
    netCashMovement: collected - operatingExpenses - paidPayouts
  }
}


export function getPeriodBounds(period, now = new Date(), timeZone = 'Asia/Kolkata') {
  const todayKey = clinicDateKey(now, timeZone)
  const [year, month] = todayKey.split('-').map(Number)
  const start = period === 'all' ? null
    : period === 'last' ? new Date(Date.UTC(year, month - 2, 1))
    : period === 'year' ? new Date(Date.UTC(year, 0, 1))
    : new Date(Date.UTC(year, month - 1, 1))
  const end = period === 'all' ? null
    : period === 'last' ? new Date(Date.UTC(year, month - 1, 1))
    : period === 'year' ? new Date(Date.UTC(year + 1, 0, 1))
    : new Date(Date.UTC(year, month, 1))
  const key = date => date ? date.toISOString().slice(0, 10) : null
  return { start: key(start), end: key(end) }
}

export function clinicDateKey(value, timeZone = 'Asia/Kolkata') {
  if (!value) return ''
  const raw = String(value)
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(raw)) return raw
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date)
}

export function isWithinPeriod(value, bounds, timeZone = 'Asia/Kolkata') {
  const key = clinicDateKey(value, timeZone)
  if (!key) return false
  return (!bounds.start || key >= bounds.start) && (!bounds.end || key < bounds.end)
}
