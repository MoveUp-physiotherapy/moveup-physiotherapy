import { answerText, fieldsOf, isEmpty } from './assessment'

// The questions of the note of one visit. Each one belongs to a letter of SOAP. The database checks the ones with "need" again.
const choice = (key, label, soap, options, more) => ({ key, label, soap, type: 'choice', options, ...more })
const long = (key, label, soap, placeholder, more) => ({ key, label, soap, type: 'long', placeholder, ...more })
export const noteFields = planned => [
  choice('feel', 'How is the patient today?', 'S', ['Better', 'Same', 'Worse', 'First visit'], { need: 'Choose how the patient is today.' }),
  { key: 'pain_now', label: 'Pain before the treatment', soap: 'S', type: 'scale' },
  long('found', 'What you found today', 'O', 'Movement, strength, walking, swelling'),
  long('given', 'Treatment you gave', 'P', 'What you did in this visit', { need: 'Write the treatment that you gave.', fill: planned && { label: 'Same as planned', text: planned } }),
  choice('response', 'After the treatment', 'A', ['Better', 'No change', 'Worse'], { need: 'Choose how the patient was after the treatment.' }),
  long('response_note', 'What got worse, and what you did', 'A', '', { need: 'Write what got worse and what you did.', show: a => a.response === 'Worse' }),
  choice('next', 'Next', 'P', ['Continue the same', 'Change the treatment', 'Assess again', 'Ready to finish'], { need: 'Choose what comes next.' }),
  long('says', 'Patient’s words', 'S', '', { more: 'What the patient says' }),
  { key: 'pain_after', label: 'Pain after the treatment', soap: 'A', type: 'scale', more: 'Pain after the treatment' },
  long('next_note', 'Plan for the next visit', 'P', 'Exercises, precautions, what to check', { more: 'Plan for the next visit' })
]
const all = noteFields()
const soap = [['S', 'Patient'], ['O', 'Findings'], ['A', 'Response'], ['P', 'Treatment and plan']]

export const missingIn = answers => fieldsOf({ fields: all }, answers).find(field => field.need && isEmpty(answers[field.key]))
// Leaves out empty answers and answers to questions that are not shown any more.
export const tidy = answers => Object.fromEntries(fieldsOf({ fields: all }, answers).filter(field => !isEmpty(answers[field.key])).map(field => [field.key, answers[field.key]]))
export const noteParts = answers => soap.map(([letter, title]) => ({ letter, title, fields: fieldsOf({ fields: all }, answers).filter(field => field.soap === letter && !isEmpty(answers[field.key])) })).filter(part => part.fields.length)
export const noteText = answers => noteParts(answers).map(part => part.fields.map(field => `${field.label}: ${answerText(field, answers[field.key])}`).join('\n')).join('\n')
export const changes = (before, after) => all.filter(field => (before[field.key] || '') !== (after[field.key] || '')).map(field => ({ label: field.label, was: answerText(field, before[field.key]) || 'Nothing', now: answerText(field, after[field.key]) || 'Nothing' }))
export const same = (a, b) => !changes(a, b).length

// Until the server has the text, it also stays in this browser, so that a refresh or a lost connection does not lose it.
const key = id => `moveup-note-${id}`
export function localNote(id, me) {
  try { const found = JSON.parse(localStorage.getItem(key(id))); return found && (!me || found.me === me) ? found : null } catch { return null }
}
export const keepLocal = (id, note) => { try { localStorage.setItem(key(id), JSON.stringify(note)); return true } catch { return false } }
export const dropLocal = id => { try { localStorage.removeItem(key(id)) } catch { /* nothing was kept */ } }
