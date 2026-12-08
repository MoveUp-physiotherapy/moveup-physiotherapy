import test from 'node:test'
import assert from 'node:assert/strict'
import { groupNumericOutcomes } from './clinicalRecords.js'

test('numeric trends keep different regions, sides and units separate', () => {
  const groups = groupNumericOutcomes([
    { id:'1', measure_name:'Range of motion', body_region:'Knee', laterality:'Right', unit:'degrees', value_numeric:90, measured_at:'2026-01-01' },
    { id:'2', measure_name:'Range of motion', body_region:'Knee', laterality:'Left', unit:'degrees', value_numeric:100, measured_at:'2026-01-02' },
    { id:'3', measure_name:'Range of motion', body_region:'Knee', laterality:'Right', unit:'degrees', value_numeric:95, measured_at:'2026-01-03' },
    { id:'4', measure_name:'Range of motion', body_region:'Knee', laterality:'Right', unit:'radians', value_numeric:1.5, measured_at:'2026-01-04' }
  ])
  assert.equal(groups.length, 3)
  assert.deepEqual(groups.find(x => x.label.includes('Right') && x.label.includes('degrees')).rows.map(x => x.value_numeric), [90,95])
})

test('numeric trend points are ordered from earliest to latest', () => {
  const [group] = groupNumericOutcomes([
    { id:'late', measure_name:'NPRS', value_numeric:'3', unit:'/10', measured_at:'2026-02-02' },
    { id:'early', measure_name:'NPRS', value_numeric:'7', unit:'/10', measured_at:'2026-02-01' }
  ])
  assert.deepEqual(group.rows.map(x => x.id), ['early','late'])
})

test('text-only outcomes are not presented as numeric chart points', () => {
  const groups = groupNumericOutcomes([
    { id:'text', measure_name:'Patient-specific outcome', value_text:'Able to climb stairs', value_numeric:null, measured_at:'2026-01-01' },
    { id:'numeric', measure_name:'NPRS', value_numeric:4, measured_at:'2026-01-02' }
  ])
  assert.equal(groups.length, 1)
  assert.equal(groups[0].rows.length, 1)
  assert.equal(groups[0].rows[0].id, 'numeric')
})

test('empty and invalid numeric values produce no trend groups', () => {
  assert.deepEqual(groupNumericOutcomes([]), [])
  assert.deepEqual(groupNumericOutcomes([{ measure_name:'NPRS', value_numeric:'not-a-number' }]), [])
})
