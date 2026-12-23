import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildScheduledOccurrences, clinicPeriodRange, dateKeyInTimezone,
  reportDateRange, sumChargedSessions
} from './preSaleReconciliation.js'

test('clinic date uses Asia/Kolkata around UTC midnight', () => {
  assert.equal(dateKeyInTimezone('2026-12-07T18:29:59.000Z'), '2026-12-07')
  assert.equal(dateKeyInTimezone('2026-12-07T18:30:00.000Z'), '2026-12-08')
})

test('report range includes the complete final IST day and excludes next midnight', () => {
  const [from, to] = reportDateRange('2026-12-01', '2026-12-08', 'Asia/Kolkata')
  assert.equal(from.toISOString(), '2026-11-30T18:30:00.000Z')
  assert.equal(to.toISOString(), '2026-12-08T18:30:00.000Z')
  assert.equal(dateKeyInTimezone(new Date(to.getTime() - 1), 'Asia/Kolkata'), '2026-12-08')
  assert.equal(dateKeyInTimezone(to, 'Asia/Kolkata'), '2026-12-09')
})

test('monthly dashboard range and reports share clinic timezone boundaries', () => {
  const now = new Date('2026-12-08T06:00:00.000Z')
  const [from, to] = clinicPeriodRange('month', 'Asia/Kolkata', now)
  assert.equal(from.toISOString(), '2026-11-30T18:30:00.000Z')
  assert.equal(to.toISOString(), '2026-12-31T18:30:00.000Z')
})

test('monthly generation is idempotent when its first result already exists', () => {
  const schedule = {
    id: 'schedule-1', patient_id: 'patient-1', therapist_id: 'therapist-1',
    weekdays: [2], visit_time: '09:00', duration_minutes: 60,
    starts_on: '2027-01-01', visit_address: 'Clinic address', service_type: 'Physiotherapy'
  }
  const options = { timeZone: 'Asia/Kolkata', today: '2027-01-01', now: '2026-12-31T18:30:00.000Z' }
  const firstRun = buildScheduledOccurrences(schedule, '2027-01', [], [], options)
  assert.ok(firstRun.length > 0)
  const secondRun = buildScheduledOccurrences(schedule, '2027-01', firstRun, [], options)
  assert.equal(secondRun.length, 0)
})

test('dashboard, daily and reports share the same billable-status rule', () => {
  const sessions = [
    { billing_status: 'billed', session_charge: 500 },
    { billing_status: 'unbilled', session_charge: 350 },
    { billing_status: 'waived', session_charge: 800 },
    { billing_status: 'package', session_charge: 900 }
  ]
  assert.equal(sumChargedSessions(sessions), 850)
})
