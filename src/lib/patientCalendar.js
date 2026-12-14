export function buildCancelledAppointmentCounts(appointments = [], patientId, year, month) {
  const counts = new Map()
  for (const appointment of appointments) {
    if (appointment.patient_id !== patientId || !['cancelled', 'no_show'].includes(appointment.status) || !appointment.scheduled_start) continue
    const date = new Date(appointment.scheduled_start)
    if (!Number.isFinite(date.getTime()) || date.getFullYear() !== year || date.getMonth() !== month) continue
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const current = counts.get(key) || { cancelled: 0, noShow: 0 }
    if (appointment.status === 'cancelled') current.cancelled += 1
    if (appointment.status === 'no_show') current.noShow += 1
    counts.set(key, current)
  }
  return counts
}
