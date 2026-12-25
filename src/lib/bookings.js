import { fmtDay, toDateInput } from './dates'

// One card follows a person from the first call to the first completed visit. It is a row of booking_requests.
export const problemAreas = ['Neck', 'Shoulder', 'Elbow', 'Wrist or hand', 'Upper back', 'Lower back', 'Hip', 'Knee', 'Ankle or foot', 'Balance or walking', 'Stroke or nerve problem', 'After surgery', 'Whole body', 'Other']
export const sideLabels = { right: 'Right', left: 'Left', both: 'Both' }

// "Knee, right". A website request keeps the words the person chose there, such as "Neck pain".
export const problemText = (problem, side) => [problem, side === 'both' ? 'both sides' : side].filter(Boolean).join(', ')

export const lastDigits = phone => String(phone || '').replace(/\D/g, '').slice(-10)

// Without a call-back day the person is waiting for a first call, so it is due now.
export const isDue = row => !row.call_back_on || String(row.call_back_on).slice(0, 10) <= toDateInput(new Date())
export const callText = row => {
  if (!row.call_back_on) return 'Call now'
  const day = String(row.call_back_on).slice(0, 10), today = toDateInput(new Date())
  return day === today ? 'Today' : day < today ? `Since ${fmtDay(`${day}T00:00`)}` : fmtDay(`${day}T00:00`)
}

// The same rules as booking_is_open and is_lead in the database, for the owner's screens.
export function openBookings(requests, appointments) {
  const booked = new Set(appointments.filter(x => ['requested', 'confirmed', 'completed'].includes(x.status)).map(x => x.patient_id))
  return requests.filter(x => x.patient_id ? x.status !== 'cancelled' && !booked.has(x.patient_id) : x.status === 'pending' || x.status === 'contacted')
}
export function leadIds(requests, appointments) {
  const seen = new Set(appointments.filter(x => x.status === 'completed').map(x => x.patient_id))
  return new Set(requests.map(x => x.patient_id).filter(id => id && !seen.has(id)))
}

// The answer in "Edit patient" wins over the one in the booking form. The same rule as whatsapp_agreed in the database.
export const whatsappAgreed = (patient, card) => patient?.whatsapp_consent ?? card?.whatsapp_consent ?? false
