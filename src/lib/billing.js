// Session counts, charges and payment status. The same counting rule is in app_private.session_progress in the database.
import { toDateInput } from './dates'

export const money = n => '₹' + Number(n || 0).toLocaleString('en-IN')
export const methodLabels = { cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank transfer', card: 'Card', other: 'Other' }
export const billingLabels = { unbilled: 'Charge not set', billed: 'Charged', waived: 'No charge', package_covered: 'In package' }
export const isCharged = status => status === 'unbilled' || status === 'billed'
export const chargeText = session => session.billing_status === 'waived' ? 'No charge' : session.billing_status === 'package_covered' ? 'In package'
  : session.session_charge == null ? 'Not set' : money(session.session_charge)
export const patientNo = patient => patient?.patient_number ? `P-${String(patient.patient_number).padStart(4, '0')}` : ''

// A clinic fee of 0 means that the owner has not set one.
export const clinicFee = settings => Number(settings?.default_session_fee) || null
export const feeFor = (patient, settings) => patient?.default_session_fee ?? clinicFee(settings)

const day = value => toDateInput(new Date(value))
const byDate = (a, b) => new Date(a.session_date) - new Date(b.session_date)

// The course that covers a day: the plan that started last, until the next plan starts.
export function courseOn(plans, date) {
  const sorted = [...plans].sort((a, b) => a.starts_on < b.starts_on ? -1 : 1)
  const index = sorted.filter(plan => plan.starts_on <= date).length - 1
  return { plan: sorted[index] || null, from: sorted[index]?.starts_on || '', next: sorted[index + 1]?.starts_on || '' }
}
export const inCourse = (course, session) => day(session.session_date) >= course.from && (!course.next || day(session.session_date) < course.next)

// Sessions and plans of one patient. Returns session id -> { number, planned }.
export function numberSessions(sessions, plans) {
  const counts = new Map(), result = new Map()
  for (const session of [...sessions].sort(byDate)) {
    const { plan } = courseOn(plans, day(session.session_date)), key = plan?.id || ''
    counts.set(key, (counts.get(key) || 0) + 1)
    result.set(session.id, { number: counts.get(key), planned: plan?.total_sessions || null })
  }
  return result
}
// Sessions done up to and including a day, in the course of that day.
export function progressOn(sessions, plans, date) {
  const course = courseOn(plans, date)
  const done = sessions.filter(session => day(session.session_date) <= date && inCourse(course, session)).length
  const planned = course.plan?.total_sessions || null
  return { ...course, done, planned, left: planned == null ? null : Math.max(0, planned - done) }
}
export const numberText = ({ number, planned } = {}) => !number ? '—' : planned ? `${number} of ${planned}` : String(number)

// Payments of a patient settle the oldest sessions first. Returns session id -> 'Paid' | 'Part paid' | 'Due' | '' (nothing to pay).
export function settleSessions(sessions, payments) {
  let left = payments.filter(p => p.status === 'completed').reduce((sum, p) => sum + Number(p.amount), 0)
  const result = new Map()
  for (const session of [...sessions].sort(byDate)) {
    const charge = isCharged(session.billing_status) ? Number(session.session_charge || 0) : 0
    if (!charge) { result.set(session.id, ''); continue }
    result.set(session.id, left >= charge ? 'Paid' : left > 0 ? 'Part paid' : 'Due')
    left = Math.max(0, left - charge)
  }
  return result
}
export const accountStatus = ({ charged, paid }) => charged <= paid ? (paid > charged ? 'Advance' : charged ? 'Paid' : '') : paid > 0 ? 'Part paid' : 'Not paid'
export const payClass = { Paid: 'completed', Advance: 's-scheduled', 'Part paid': 'requested', Due: 'cancelled', 'Not paid': 'cancelled' }

export const referralOptions = ['Doctor referral', 'Hospital referral', 'Existing patient', 'Family or friend', 'Social media', 'Website', 'Google search', 'Walk-in', 'Other']
// Words used before 24 December 2026. Stored records keep them, and the app shows them under the new name.
const earlierNames = { Doctor: 'Doctor referral', 'Friend or family': 'Family or friend' }
export const referralName = source => earlierNames[source] || source || ''
// 'Google / online' could mean the website or a search, so an old patient keeps it until someone chooses.
export const referralChoices = current => !current || referralOptions.includes(current) ? referralOptions : [...referralOptions, current]
export const referralText = patient => referralName(patient.referral_source) === 'Other' ? patient.referral_source_other || 'Other' : referralName(patient.referral_source)
