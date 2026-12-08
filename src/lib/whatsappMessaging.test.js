import test from 'node:test'
import assert from 'node:assert/strict'
import { getTreatmentDayNumber, ordinalDay } from './whatsappMessaging.js'

test('treatment day counts calendar days from first completed visit', () => {
  assert.equal(getTreatmentDayNumber([], '2026-12-08'), 1)
  assert.equal(getTreatmentDayNumber(['2026-12-08'], '2026-12-11'), 4)
})

test('treatment day uses earliest completed session and handles year boundaries', () => {
  assert.equal(getTreatmentDayNumber(['2026-12-10', '2026-12-08'], '2026-12-11'), 4)
  assert.equal(getTreatmentDayNumber(['2026-12-31'], '2027-01-01'), 2)
})

test('ordinal day suffix is correct, including teen exceptions', () => {
  assert.equal(ordinalDay(1), '1st')
  assert.equal(ordinalDay(2), '2nd')
  assert.equal(ordinalDay(3), '3rd')
  assert.equal(ordinalDay(4), '4th')
  assert.equal(ordinalDay(11), '11th')
  assert.equal(ordinalDay(12), '12th')
  assert.equal(ordinalDay(13), '13th')
  assert.equal(ordinalDay(21), '21st')
})

test('invalid date keys are rejected', () => {
  assert.throws(() => getTreatmentDayNumber([], '2026-02-30'), /Invalid calendar date/)
})
