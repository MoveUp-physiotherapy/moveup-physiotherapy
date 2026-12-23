export function groupNumericOutcomes(rows = []) {
  const groups = new Map()
  for (const row of rows) {
    if (row.value_numeric === null || row.value_numeric === undefined || row.value_numeric === '') continue
    const value = Number(row.value_numeric)
    if (!Number.isFinite(value)) continue
    const measure = String(row.measure_name || 'Outcome measure').trim()
    const region = String(row.body_region || '').trim()
    const side = String(row.laterality || '').trim()
    const unit = String(row.unit || '').trim()
    const key = JSON.stringify([measure.toLocaleLowerCase(), region.toLocaleLowerCase(), side.toLocaleLowerCase(), unit.toLocaleLowerCase()])
    if (!groups.has(key)) {
      const details = [region, side, unit].filter(Boolean).join(' · ')
      groups.set(key, { key, label: details ? `${measure} · ${details}` : measure, rows: [] })
    }
    groups.get(key).rows.push({ ...row, value_numeric: value })
  }
  return [...groups.values()]
    .map(group => ({ ...group, rows: group.rows.slice().sort((a,b) => new Date(a.measured_at) - new Date(b.measured_at)) }))
    .sort((a,b) => a.label.localeCompare(b.label))
}

export function canWriteClinicalRecord({ role, userId, assignedTherapist, appointments = [] } = {}) {
  if (role === 'admin') return true
  if (role !== 'physiotherapist' || !userId) return false
  return assignedTherapist === userId || appointments.some(
    appointment => appointment.therapist_id === userId && appointment.status !== 'cancelled'
  )
}
