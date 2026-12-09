import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCancelledAppointmentCounts } from './patientCalendar.js'

test('calendar counts cancelled and no-show appointments for the selected patient and month', () => {
  const counts = buildCancelledAppointmentCounts([
    { patient_id:'p1', status:'cancelled', scheduled_start:'2026-12-09T12:00:00Z' },
    { patient_id:'p1', status:'no_show', scheduled_start:'2026-12-09T14:00:00Z' },
    { patient_id:'p1', status:'completed', scheduled_start:'2026-12-10T12:00:00Z' },
    { patient_id:'p2', status:'cancelled', scheduled_start:'2026-12-09T12:00:00Z' },
    { patient_id:'p1', status:'cancelled', scheduled_start:'2027-01-01T12:00:00Z' }
  ], 'p1', 2026, 11)
  assert.deepEqual(counts.get('2026-12-09'), { cancelled:1, noShow:1 })
  assert.equal(counts.has('2026-12-10'), false)
  assert.equal(counts.size, 1)
})

test('calendar ignores invalid and missing appointment dates', () => {
  const counts = buildCancelledAppointmentCounts([
    { patient_id:'p1', status:'cancelled', scheduled_start:'not-a-date' },
    { patient_id:'p1', status:'cancelled', scheduled_start:null }
  ], 'p1', 2026, 11)
  assert.equal(counts.size, 0)
})
