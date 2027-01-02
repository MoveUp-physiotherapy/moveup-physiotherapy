import { answerText, fieldsOf, kindTitle, partsOf } from './assessment'
import { patientNo } from './billing'
import { noteText } from './visitNote'
import { roleLabels } from './roles'

// Turns the answer of clinic_backup into sheets. Names stand beside the ids, for people.
// Every stored column of the table is there too, so that the records can be put back from the file.

const names = {
  patients: 'Patients', appointments: 'Visits', payments: 'Payments', session_records: 'Sessions', clinical_assessments: 'Assessments', visit_notes: 'Visit notes', treatment_plans: 'Diagnosis and treatment',
  booking_requests: 'Bookings', session_plans: 'Courses of treatment', patient_visit_schedules: 'Weekly visits', patient_leave_days: 'Patient leave', treatment_stops: 'Ended treatment', waiting_list: 'Waiting list',
  staff_attendance: 'Staff attendance', staff_hours: 'Working hours', staff_time_off: 'Time off of staff', attendance_marks: 'Time in and out', visit_check_ins: 'Home check-ins', clinic_settings: 'Clinic details', clinical_assessment_versions: 'Earlier assessments', visit_note_corrections: 'Corrected notes',
  patient_home_points: 'Patient homes', patient_research_consents: 'Research consent', patient_consents: 'Consents', patient_packages: 'Packages', payment_allocations: 'Payment parts',
  clinical_outcome_measures: 'Measurements', workspace_role_permissions: 'Role switches', staff_role_assignments: 'Staff roles', workspace_audit_log: 'History of changes'
}
const words = key => { const text = key.replace(/_/g, ' '); return text[0].toUpperCase() + text.slice(1) }

// Times are written in India time, in a form that sorts.
const india = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
export const timeText = value => { const p = Object.fromEntries(india.formatToParts(new Date(value)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}` }
const plain = v => v == null ? null : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'object' ? JSON.stringify(v)
  : typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(v) ? timeText(v) : v

// What people look for first. The database gives the columns in no useful order.
const lead = ['full_name', 'patient_name', 'phone', 'email', 'date_of_birth', 'address', 'scheduled_start', 'scheduled_end', 'payment_date', 'session_date', 'assessment_date', 'time_in', 'time_out',
  'amount', 'payment_method', 'session_charge', 'billing_status', 'status', 'action', 'diagnosis', 'interventions', 'service_type', 'service', 'area', 'visit_type', 'visit_address']
const technical = key => key === 'id' || key.endsWith('_id')
const newest = key => (a, b) => String(b[key] ?? '').localeCompare(String(a[key] ?? ''))
const sortBy = { patients: (a, b) => a.patient_number - b.patient_number, appointments: newest('scheduled_start'), payments: newest('payment_date'), session_records: newest('session_date') }

function assessmentText(part, row) {
  const answers = row.answers || {} // an assessment done elsewhere has the parts r and c, the report and the own check
  return partsOf(row.kind, answers).filter(x => x.key === part || (part === 'o' && 'rc'.includes(x.key))).flatMap(x => fieldsOf(x, answers))
    .filter(field => field.type !== 'files').map(field => [field.label, answerText(field, answers[field.key], answers)]).filter(([, text]) => text).map(([label, text]) => `${label}: ${text}`).join('\n')
}

export function backupSheets(data) {
  const { tables, emails } = data
  const patient = new Map((tables.patients || []).map(x => [x.id, x])), person = new Map((tables.profiles || []).map(x => [x.id, x])), visit = new Map((tables.appointments || []).map(x => [x.id, x]))
  const rolesOf = id => (tables.staff_role_assignments || []).filter(x => x.user_id === id).map(x => x.role)
  const byName = {
    patient_id: ['Patient', id => patient.get(id)?.full_name], therapist_id: ['Therapist', id => person.get(id)?.full_name], assigned_therapist: ['Therapist name', id => person.get(id)?.full_name],
    received_by: ['Received by name', id => person.get(id)?.full_name], user_id: ['Staff member', id => person.get(id)?.full_name], actor_user_id: ['Done by', id => person.get(id)?.full_name]
  }
  function sheet(name, rows, first = []) {
    const keys = [...new Set(rows.flatMap(Object.keys))].sort((a, b) => (lead.indexOf(a) + 1 || 99) - (lead.indexOf(b) + 1 || 99)), front = keys.filter(key => lead.includes(key))
    const found = Object.keys(byName).filter(key => keys.includes(key) && !(name === 'Patients' && key === 'user_id')).map(key => [byName[key][0], row => byName[key][1](row[key])])
    const stored = list => list.map(key => [words(key), row => plain(row[key])])
    const who = keys.includes('patient_id') ? found.splice(0, 1) : name === 'Patients' ? first.slice(0, 1) : [], more = name === 'Patients' ? first.slice(1) : first
    const columns = [...who, ...stored(front), ...found, ...more, ...stored(keys.filter(key => !lead.includes(key) && !technical(key))), ...stored(keys.filter(technical))]
    return { name, columns: columns.map(([title]) => title), rows: rows.map(row => columns.map(([, find]) => find(row) ?? null)) }
  }

  const staff = (tables.profiles || []).filter(x => x.role !== 'patient'), staffColumns = [['Roles', x => [x.id === data.clinic.owner_user_id && 'Clinic owner', ...rolesOf(x.id).map(role => roleLabels[role] || role)].filter(Boolean).join(', ')], ['Sign-in email', x => emails[x.id]]]
  const has = (...roles) => staff.filter(x => rolesOf(x.id).some(role => roles.includes(role)))
  const extra = {
    patients: [['Patient ID', patientNo], ['Sessions done', x => (tables.session_records || []).filter(s => s.patient_id === x.id).length],
      ['Total charged', x => sum((tables.session_records || []).filter(s => s.patient_id === x.id && s.billing_status === 'billed'), 'session_charge')],
      ['Total paid', x => sum((tables.payments || []).filter(p => p.patient_id === x.id && p.status === 'completed'), 'amount')]],
    clinical_assessments: [['Form', x => x.kind ? kindTitle(x.kind, x.answers || {}) : null], ['What the patient says', x => x.kind ? assessmentText('s', x) : null], ['Findings', x => x.kind ? assessmentText('o', x) : null], ['Assessment', x => x.kind ? assessmentText('a', x) : null], ['Plan', x => x.kind ? assessmentText('p', x) : null]],
    visit_notes: [['Visit', x => visit.has(x.appointment_id) ? timeText(visit.get(x.appointment_id).scheduled_start) : null], ['Signed by name', x => person.get(x.signed_by)?.full_name], ['Note', x => noteText(x.answers || {})]],
    visit_note_corrections: [['Patient', x => patient.get(tables.visit_notes?.find(n => n.id === x.note_id)?.patient_id)?.full_name], ['Corrected by name', x => person.get(x.corrected_by)?.full_name], ['Text before', x => noteText(x.answers || {})]],
    visit_check_ins: [['Patient', x => patient.get(visit.get(x.appointment_id)?.patient_id)?.full_name]]
  }
  const order = Object.keys(names), rest = Object.keys(tables).filter(key => key !== 'profiles').sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
  const make = key => sheet(names[key] || words(key), sortBy[key] ? [...tables[key]].sort(sortBy[key]) : tables[key], extra[key])
  const [first, ...others] = rest.filter(key => key === 'patients' || tables[key].length).map(make)
  const people = [
    sheet('Reception', has('receptionist'), staffColumns), sheet('Therapists', has('clinical_therapist', 'visiting_therapist'), staffColumns),
    sheet('Owner', staff.filter(x => !rolesOf(x.id).length), staffColumns)
  ].filter(x => x.rows.length)
  const sheets = [first, ...people, ...others]
  const about = { name: 'About this file', columns: ['Backup of', data.clinic.name], rows: [
    ['Made on', timeText(data.made_at)], ['Times', 'India time'], ['Private', 'This file has private patient details. Keep it in a safe place and do not share it.'],
    ['Not in this file', 'Photos, uploaded report files, check-in locations and passwords'], ['Clinic id', data.clinic.id], [null, null], ['Sheet', 'Records'], ...sheets.map(x => [x.name, x.rows.length])] }
  return [...sheets, about]
}
const sum = (rows, key) => rows.reduce((n, x) => n + Number(x[key] || 0), 0)
export const backupCounts = data => Object.fromEntries(Object.entries(data.tables).map(([key, rows]) => [key, rows.length]))
