// Role names and the kinds of visit. What each role may do is decided in the database, not here.
export const roleLabels = {
  receptionist: 'Receptionist',
  clinical_therapist: 'Clinical therapist',
  visiting_therapist: 'Visiting therapist'
}
export const roleNotes = {
  receptionist: 'Manages bookings, patients and appointments.',
  clinical_therapist: 'Treats patients at the clinic.',
  visiting_therapist: 'Treats patients at their homes.'
}
export const roleOrder = Object.keys(roleLabels)

export const visitTypeLabels = { home: 'Patient’s home', clinic: 'Clinic' }
export const CLINIC_ADDRESS = 'At the clinic'
const therapistRoleFor = { home: 'visiting_therapist', clinic: 'clinical_therapist' }

// The owner can take any visit. Other people need the matching therapist role.
export const canTreat = (person, visitType) => person.is_active &&
  (person.role !== 'staff' || (person.staff_role_assignments || []).some(x => x.role === therapistRoleFor[visitType]))
