import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateInvoiceTotals, getPackageUsage, summarizeCashflow } from './clinicCrm.js'

test('package credits are derived from the persisted usage counter and expiry date', () => {
  const pkg = { id:'pkg-1', total_sessions:10, sessions_used:6, status:'active', valid_until:'2027-01-01' }
  assert.deepEqual(getPackageUsage(pkg, [], '2026-12-14'), {
    used:6,total:10,remaining:4,expired:false,available:true
  })
  assert.equal(getPackageUsage({...pkg,valid_until:'2026-12-13'}, [], '2026-12-14').available,false)
  assert.equal(getPackageUsage({...pkg,sessions_used:10}, [], '2026-12-14').available,false)
})

test('package usage can be reconstructed from linked session records when no counter is returned', () => {
  const sessions=[{patient_package_id:'pkg-2'},{patient_package_id:'pkg-2'},{patient_package_id:'other'}]
  assert.deepEqual(getPackageUsage({id:'pkg-2',total_sessions:5,status:'active'},sessions,'2026-12-14'),{
    used:2,total:5,remaining:3,expired:false,available:true
  })
})

test('invoice totals calculate line quantities and optional tax conservatively', () => {
  const result=calculateInvoiceTotals([
    {description:'Physiotherapy session',quantity:'3',rate:'100'},
    {description:'',quantity:'1',rate:'500'},
    {description:'Home visit surcharge',quantity:'1',rate:'50'}
  ],18)
  assert.equal(result.items.length,2)
  assert.equal(result.subtotal,350)
  assert.equal(result.taxAmount,63)
  assert.equal(result.total,413)
})

test('cashflow excludes pending payouts and avoids double-counting provider fees entered as expenses', () => {
  const result=summarizeCashflow({
    payments:[{amount:1000,status:'completed'},{amount:300,status:'refunded'}],
    expenses:[{amount:100,category:'Travel and fuel'},{amount:200,category:'Therapist fee'}],
    payouts:[{amount:150,status:'paid'},{amount:75,status:'pending'}],
    sessions:[{session_charge:500,billing_status:'billed'},{session_charge:0,billing_status:'waived'}]
  })
  assert.deepEqual(result,{
    collected:1000,operatingExpenses:100,paidPayouts:150,pendingPayouts:75,
    sessionCharges:500,completedVisits:2,netCashMovement:750
  })
})
