import { problemAreas, problemText } from './bookings'
import { fmtDate } from './dates'

// The assessment form: S, O, A and P for each speciality.
// To add a speciality, add one entry to `specialities`. To change a question, change it here. No database change is needed,
// because the answers are stored as they are. Only the answers named in check_assessment are also checked by the database.
// Keep the key of a question when its wording changes, otherwise the answers of earlier assessments disappear from view.
//
// Field types: text, long, date, choice (one), chips (many), scale (0 to 10), select, warnings, table, diagnosis, files.
//   need: message when the answer is missing.  show: only for some answers.  more: the name of a closed group.
//   alert: a warning for some values.  table: rows and columns, a column with options is a list to choose from.
//
// Sources: the clinic's orthopaedic and neurological assessment sheets, and the Assessment and Management Clinical Protocols
// of the Physiotherapy Council of Kenya (2023), for heart and lungs. For sports, the 2016 Bern consensus statement on return
// to sport (Ardern and others, BJSM). Only the names of findings, tests and gradings are used.

const yes = (...values) => values.map(x => [x, x])
const RL = options => [['r', 'Right', options], ['l', 'Left', options]]
const table = (key, label, rows, columns, rest) => ({ key, label, type: 'table', rows: typeof rows === 'function' ? rows : () => rows, columns: typeof columns === 'function' ? columns : () => columns, ...rest })
const long = (key, label, placeholder, rest) => ({ key, label, type: 'long', placeholder, ...rest })
const text = (key, label, placeholder, rest) => ({ key, label, type: 'text', placeholder, ...rest })
const choice = (key, label, options, rest) => ({ key, label, type: 'choice', options, ...rest })
const chips = (key, label, options, rest) => ({ key, label, type: 'chips', options, ...rest })
const more = (name, ...fields) => fields.map(field => ({ ...field, more: name }))

// ---------------------------------------------------------------------------
// Movements and special tests of each body area
// ---------------------------------------------------------------------------

const spine = ['Flexion', 'Extension', 'Side bend, right', 'Side bend, left', 'Rotation, right', 'Rotation, left']
const ball = ['Flexion', 'Extension', 'Abduction', 'Adduction', 'External rotation', 'Internal rotation']
const areas = {
  Neck: { moves: spine, tests: ['Spurling (foraminal compression)', 'Upper limb tension test', 'Shoulder depression', 'Shoulder abduction', 'Jackson compression', 'Valsalva', 'Vertebral artery test'] },
  'Upper back': { moves: spine, tests: ['Slump'] },
  'Lower back': { moves: spine, tests: ['Slump', 'Straight leg raise', 'Crossed straight leg raise', 'Prone knee bend', 'Valsalva', 'Schober', 'Stoop', 'SI approximation', 'SI gapping', 'Sacroiliac rocking', 'Gaenslen', 'Yeoman'] },
  Shoulder: { sides: true, moves: ball, tests: ['Speed', 'Yergason', 'Lippman', 'Empty can (supraspinatus)', 'Drop arm', 'Neer', 'Hawkins', 'Roos', 'Wright', 'Adson', 'Allen', 'ULTT 1 (median)', 'ULTT 2', 'ULTT 3 (radial)', 'ULTT 4 (ulnar)', 'Apprehension', 'Rockwood', 'Dugas', 'Posterior apprehension', 'Push pull', 'Sulcus', 'Clunk'] },
  Elbow: { sides: true, moves: ['Flexion', 'Extension', 'Supination', 'Pronation'], tests: ['Medial and lateral ligament stress', 'Cozen', 'Mill', 'Golfer’s elbow', 'Wartenberg', 'Elbow flexion', 'Pronator teres'] },
  'Wrist or hand': { sides: true, moves: ['Flexion', 'Extension', 'Radial deviation', 'Ulnar deviation'], tests: ['Finkelstein', 'Sweater finger', 'Bunnell-Littler', 'Phalen', 'Reverse Phalen', 'Froment'] },
  Hip: { sides: true, moves: ball, tests: ['FABER (Patrick)', 'Stinchfield', 'Thomas', 'Rectus femoris contracture', 'Ober', 'Piriformis'] },
  Knee: { sides: true, moves: ['Flexion', 'Extension'], tests: ['Valgus stress', 'Varus stress', 'Lachman', 'Anterior drawer', 'Posterior drawer', 'McMurray', 'Apley', 'Bounce home', 'Mediopatellar plica', 'Fluctuation', 'Patellar tap', 'Clarke', 'McConnell', 'Patellar apprehension'] },
  'Ankle or foot': { sides: true, moves: ['Dorsiflexion', 'Plantarflexion', 'Inversion', 'Eversion'], tests: ['Anterior drawer', 'Talar tilt', 'Posterior drawer', 'Thompson', 'Squeeze', 'External rotation stress'] }
}
const at = a => areas[a.area]
export const bodyAreas = Object.entries(areas).map(([name, x]) => ({ name, sides: !!x.sides, moves: x.moves }))
const power = ['0', '1', '2', '3', '4', '5']
const found = ['Positive', 'Negative']

// ---------------------------------------------------------------------------
// Warning signs. They need a doctor's opinion before treatment. The spine signs follow the International Framework for
// Red Flags for Potential Serious Spinal Pathologies (JOSPT 2020). The heart signs and the limits for blood pressure and
// pulse follow the usual reasons not to start exercise (ACSM and others, listed in PMC10847087, table 1).
// ---------------------------------------------------------------------------

export const warningSigns = {
  bladder: 'New bladder or bowel trouble', saddle: 'Numbness between the legs', weakness: 'Weakness that is getting worse', injury: 'Recent fall or serious injury',
  head: 'Hit on the head, or confused after the injury', headache: 'Sudden, very bad headache', fits: 'New fits, or less awake than before', swallow: 'New trouble in swallowing or speaking',
  cancer: 'Cancer, now or earlier', weight: 'Weight loss without a reason', fever: 'Fever or feeling very unwell', night: 'Constant pain that rest does not ease',
  chest: 'Chest pain or breathlessness', rest: 'Chest pain at rest, new or getting worse', breath: 'Breathing worse in the last few days', faint: 'Fainting', blood: 'Blood in the sputum',
  blue: 'Blue lips or fingers', calf: 'One calf swollen, hot and painful'
}
const commonSigns = ['bladder', 'saddle', 'weakness', 'injury', 'cancer', 'weight', 'fever', 'night', 'chest', 'calf']
export const signsFor = a => specialities[a.speciality]?.signs || commonSigns
const warnings = [
  { key: 'warnings', label: 'Warning signs', type: 'warnings', need: 'Check the warning signs. Choose “None of these” if there are none.' },
  long('warning_action', 'What did you decide about it?', 'For example: sent to the doctor today, no treatment before the reply', { show: a => hasWarning(a), need: 'Write what you decided about the warning signs.' })
]
const bpAlert = value => { const [, high, low] = /^\s*(\d{2,3})\s*\/\s*(\d{2,3})/.exec(value) || []; return (high >= 180 || low >= 110) && 'This blood pressure is too high to start exercise. Ask the doctor first.' }
const pulseAlert = value => parseInt(value) > 120 && 'This pulse is too fast at rest to start exercise. Ask the doctor first.'
const vitals = need => [
  text('bp', 'Blood pressure', '120/80', { short: true, alert: bpAlert, ...(need && { need: 'Measure and write the blood pressure.' }) }), text('pulse', 'Pulse in a minute', '', { short: true, alert: pulseAlert, ...(need && { need: 'Count and write the pulse.' }) }),
  text('spo2', 'Oxygen, SpO2 %', '', { short: true }), text('breaths', 'Breaths in a minute', '', { short: true }), text('temperature', 'Temperature', '', { short: true })
]

// ---------------------------------------------------------------------------
// Questions that several specialities share
// ---------------------------------------------------------------------------

const complaint = long('complaint', 'Main complaint', '', { need: 'Write the complaint.' })
const since = choice('since', 'Since when', ['Less than 6 weeks', '6 weeks to 3 months', 'More than 3 months'])
const start = choice('start', 'How did it start', ['Slowly', 'Suddenly', 'After an injury', 'After surgery'])
const trend = choice('trend', 'Now it is', ['Getting better', 'The same', 'Getting worse'])
const painNow = { key: 'pain_now', label: 'Pain now', type: 'scale', need: 'Choose the pain now, from 0 to 10.' }
const pain = [painNow,
  chips('pain_kind', 'Kind of pain', ['Dull ache', 'Sharp', 'Burning', 'Throbbing', 'Tingling or numbness', 'Stiffness']),
  text('worse', 'What makes it worse'), text('better', 'What makes it better')]
const limits = long('limits', 'What the patient cannot do now', 'Work, stairs, sleep, sitting on the floor')
const history = [
  chips('history', 'Other health problems', ['Diabetes', 'High blood pressure', 'Heart problem', 'Asthma', 'Tuberculosis', 'Thyroid', 'Osteoporosis', 'Pregnant', 'Pacemaker or implant', 'Earlier injury', 'Earlier surgery']),
  long('history_note', 'Medicines now, and details'),
  ...more('Family, work and habits', text('occupation', 'Work'), text('smoking', 'Smoking or tobacco', 'How many in a day, for how long'), text('alcohol', 'Alcohol', 'How much, for how long'), long('family', 'Family history'), long('home', 'Home and support', 'Stairs, toilet, who helps'))
]
const area = { key: 'area', label: 'Problem area', type: 'select', options: problemAreas }
const operation = long('operation', 'Operation, date and doctor’s limits', '', { show: a => a.start === 'After surgery' || a.area === 'After surgery' })
const jointMoves = [
  table('moves', 'Movement', a => at(a).moves, a => at(a).sides ? [['ar', 'Active right'], ['al', 'Active left'], ['pr', 'Passive right'], ['pl', 'Passive left']] : [['ar', 'Active'], ['pr', 'Passive'], ['n', 'Pain or note']], { show: a => !!at(a), hint: 'In degrees.' }),
  table('strength', 'Muscle strength', a => at(a).moves, a => at(a).sides ? RL(power) : [['r', 'Grade', power]], { show: a => !!at(a), hint: 'MRC grade, 0 to 5.' }),
  long('movement', 'Movement and strength', '', { show: a => !at(a) })
]
const specialTests = table('tests', 'Special tests', a => at(a).tests, a => at(a).sides ? RL(found) : [['r', 'Result', found]], { show: a => !!at(a), more: 'Special tests for this area' })
const otherTests = text('tests_note', 'Other tests and results')
const reflexGrade = ['0', '1', '2', '3', '4']
const reflexes = more('Reflexes', table('reflexes', 'Reflexes', ['Biceps', 'Triceps', 'Knee', 'Hamstrings', 'Ankle'], RL(reflexGrade), { hint: '0 absent, 1 weak, 2 normal, 3 brisk, 4 with clonus.' }),
  table('plantar', 'Plantar reflex (Babinski)', ['Plantar'], RL(['Down (normal)', 'Up (Babinski)', 'No response'])), text('reflex_note', 'Other reflexes'))
const walking = [chips('walks', 'Walking', ['Alone', 'With a person', 'Stick or walker', 'Wheelchair', 'In bed']), text('gait', 'Way of walking (gait)')]
const reports = long('reports', 'X-ray, MRI and other reports')
const look = long('look', 'What you see', 'Posture, swelling, wasting, scars, deformity')
const touch = [
  choice('tender', 'Tenderness', ['None', '1: says it hurts', '2: hurts and winces', '3: winces and pulls away', '4: does not allow touch']),
  chips('feel', 'On touch', ['Warm', 'Muscle spasm', 'Soft swelling', 'Hard swelling', 'Pitting oedema', 'Dry skin', 'Moist skin', 'Scar stuck', 'Scar free', 'Crepitus']), text('touch', 'Where, and details')
]
const lengths = more('Length and girth', table('lengths', 'Limb length and girth, cm', ['True length', 'Apparent length', 'Girth'], RL()), text('girth_place', 'Where the girth was measured'))

const assess = [
  { key: 'diagnosis', label: 'Diagnosis', type: 'diagnosis', need: 'Choose or type the diagnosis.' },
  long('reasoning', 'Findings that support it'), text('differential', 'What else it could be'), choice('level', 'How serious', ['Mild', 'Moderate', 'Severe'])
]
const plan = (example, ...extra) => [
  long('goal', 'Short-term goal', example, { need: 'Write the goal of the treatment.' }), long('goal_long', 'Long-term goal'), ...extra,
  choice('often', 'Sessions in a week', ['1', '2', '3', '4', '5', '6']), text('weeks', 'For how many weeks', '', { short: true }), { key: 'check_again', label: 'Check again on', type: 'date' },
  long('advice', 'Home programme and advice'), text('devices', 'Splint, brace or walking aid')
]

// ---------------------------------------------------------------------------
// Specialities
// ---------------------------------------------------------------------------

const joints = ['Shoulder', 'Elbow', 'Wrist and hand', 'Hip', 'Knee', 'Ankle and foot']
const feeling = ['Normal', 'Less', 'Too much', 'Wrong', 'Absent', 'Not clear']
const balanceGrade = ['Normal', 'Good', 'Fair', 'Poor', 'Zero']

export const specialities = {
  ortho: {
    label: 'Ortho', about: 'Joints, muscles, spine, after surgery',
    s: [complaint, since, start, trend, ...pain, limits, ...warnings, ...history],
    o: [area, look, ...touch, operation, ...jointMoves, specialTests, otherTests, ...walking, reports,
      ...more('End feel and resisted tests', text('end_feel', 'End feel', 'For example: hard capsular, springy block, empty'), long('resisted', 'Resisted isometric tests')),
      ...more('Sensation', table('sensation', 'Sensation', ['Area checked'], RL(['S0', 'S1', 'S2', 'S3', 'S3+', 'S4']), { hint: 'MRC sensory grade. S0 is no sensation, S4 is normal.' }), text('dermatomes', 'Dermatomes and myotomes')),
      ...reflexes, ...lengths, ...more('Blood pressure, pulse and oxygen', ...vitals())],
    a: assess, p: plan('For example: climb one floor without pain in 4 weeks')
  },
  neuro: {
    label: 'Neuro', about: 'Stroke, nerves, balance, spinal cord',
    signs: ['headache', 'fits', 'swallow', 'weakness', 'head', 'bladder', 'saddle', 'fever', 'chest', 'calf'],
    s: [complaint, since, choice('start', 'How did it start', ['Suddenly', 'Slowly', 'After an injury', 'Since birth']), trend,
      chips('troubles', 'Trouble with', ['Movement', 'Sensation', 'Balance', 'Speech', 'Memory or thinking', 'Swallowing or eating', 'Vision or hearing', 'Sleep', 'Headache', 'Fits', 'Bladder or bowel']),
      limits, ...warnings, { ...painNow, need: undefined }, ...history,
      ...more('For a child', long('birth', 'Birth history'), long('development', 'Development', 'Head control, sitting, walking, speech'))],
    o: [long('look', 'What you see', 'Posture, attitude of the limbs, splints, extra movements'), ...walking,
      choice('sitting', 'Balance, sitting', balanceGrade), choice('standing', 'Balance, standing', balanceGrade),
      table('tone', 'Muscle tone', joints, RL(['Low', '0', '1', '1+', '2', '3', '4']), { hint: 'Modified Ashworth scale. Low means flaccid.' }),
      table('power', 'Muscle power', joints, RL(power), { hint: 'MRC grade, 0 to 5.' }),
      choice('daily', 'Daily activities', ['Does alone', 'Needs some help', 'Needs full help']), text('barthel', 'Barthel index', 'Out of 100', { short: true }), text('berg', 'Berg balance scale', 'Out of 56', { short: true }), reports,
      ...more('Consciousness (Glasgow coma scale)', table('gcs', 'Glasgow coma scale', ['Eyes', 'Movement', 'Speech'], [['r', 'Score', row => row === 'Eyes' ? ['4: open by themselves', '3: to speech', '2: to pain', '1: none'] : row === 'Movement' ? ['6: follows commands', '5: localises', '4: withdraws', '3: abnormal flexion', '2: extension', '1: none'] : ['5: oriented', '4: confused', '3: wrong words', '2: sounds only', '1: none']]], { total: 15 })),
      ...more('Thinking and speech', chips('mind', 'Affected', ['Short-term memory', 'Long-term memory', 'Time', 'Place', 'Person', 'Attention', 'Judgement', 'Calculation', 'Understanding speech', 'Speaking', 'Reading or writing']), text('mind_note', 'Details')),
      ...more('Cranial nerves', table('cranial', 'Cranial nerves', ['1 Smell', '2 Sight', '3 Oculomotor', '4 Trochlear', '5 Trigeminal', '6 Abducens', '7 Facial', '8 Hearing and balance', '9 Glossopharyngeal', '10 Vagus', '11 Accessory', '12 Tongue'], RL(['Normal', 'Affected']))),
      ...more('Sensation', table('sensation', 'Sensation', ['Touch', 'Pain', 'Temperature', 'Pressure', 'Joint movement', 'Joint position', 'Vibration', 'Where touched', 'Two points', 'Object by touch', 'Weight', 'Writing on skin'], RL(feeling))),
      ...reflexes,
      ...more('Coordination', table('coordination', 'Coordination, lying or sitting', ['Finger to nose', 'Finger to therapist’s finger', 'Finger to finger', 'Finger opposition', 'Pronation and supination', 'Rebound', 'Tapping hand', 'Tapping foot', 'Past pointing', 'Heel to knee and toe', 'Heel on shin', 'Drawing a circle', 'Holding a position'], RL(['5', '4', '3', '2', '1']), { hint: '5 normal, 1 not possible.' }),
        table('equilibrium', 'Coordination, standing and walking', ['Normal standing', 'Eyes closed', 'Feet together', 'One foot', 'Bend forward and back', 'Bend to the side', 'Heel to toe walk', 'Straight line', 'Sideways', 'Backward', 'In a circle', 'On heels', 'On toes'], [['r', 'Grade', ['4', '3', '2', '1']]], { hint: '4 does it, 3 minor help, 2 more help, 1 not possible.' })),
      ...more('Movement range and girth', long('contracture', 'Tight joints and range'), long('involuntary', 'Tremor or other extra movements'), text('girth_place', 'Muscle girth')),
      ...more('Breathing, bladder and bowel', text('chest', 'Breathing and chest expansion'), chips('continence', 'Bladder and bowel', ['Normal', 'Leaks urine', 'Cannot pass urine', 'Catheter', 'Bowel trouble'])),
      ...more('Blood pressure, pulse and oxygen', ...vitals())],
    a: assess, p: plan('For example: sit without support for 5 minutes in 2 weeks')
  },
  cardio: {
    label: 'Cardio and lungs', about: 'Heart, breathing, after chest surgery',
    signs: ['rest', 'breath', 'faint', 'blood', 'blue', 'fever', 'calf', 'weight'],
    s: [complaint, since, start, trend,
      chips('symptoms', 'Symptoms', ['Breathlessness', 'Dry cough', 'Cough with sputum', 'Chest pain', 'Wheezing', 'Swollen ankles', 'Dizziness', 'Tiredness', 'Sweating', 'Hoarse voice', 'Poor sleep', 'Loss of appetite']),
      choice('mmrc', 'Breathless when', ['0: only on hard exercise', '1: walking fast or uphill', '2: slower than others', '3: after about 100 metres', '4: dressing, or cannot go out'], { hint: 'mMRC scale.' }),
      choice('nyha', 'Heart class (NYHA)', ['1', '2', '3', '4'], { hint: '1 no limits, 2 slight, 3 marked, 4 symptoms at rest.' }),
      chips('sputum', 'Sputum', ['None', 'Clear or white', 'Yellow or green', 'Frothy', 'Rusty', 'Bad smell'], { show: a => a.symptoms?.includes('Cough with sputum') }),
      ...warnings, painNow, text('worse', 'What brings the pain or breathlessness'), text('better', 'What eases it'), limits,
      long('operation', 'Heart or chest operation, stent, date', '', {}), ...history],
    o: [...vitals(true), long('chest', 'Chest, by looking', 'Shape, symmetry, expansion, breathing pattern'), long('auscultation', 'Breath sounds (auscultation)'),
      choice('oedema', 'Ankle swelling', ['None', 'One side', 'Both sides']), text('walk6', '6-minute walk, metres', '', { short: true }), text('exertion', 'Effort after it (Borg)', '', { short: true }), ...walking, reports,
      ...more('Palpation and percussion', text('palpation', 'Palpation'), text('percussion', 'Percussion')),
      ...more('Lung tests', text('pft', 'Lung function or spirometry'), text('peak', 'Peak flow')),
      ...more('Skin, legs and strength', text('skin', 'Skin, wounds and ulcers'), text('claudication', 'Leg pain on walking, after how far'), text('movement', 'Strength and movement'), text('continence_note', 'Bladder control when coughing'))],
    a: assess, p: plan('For example: walk 10 minutes without stopping in 3 weeks')
  },
  sports: {
    label: 'Sports', about: 'Players and sports injuries',
    signs: ['head', ...commonSigns],
    s: [complaint, text('sport', 'Sport', '', { need: 'Write the sport.' }), choice('sport_level', 'Level', ['For fitness', 'School or club', 'State', 'National', 'Professional']), text('position', 'Position or event'), choice('dominant', 'Stronger side', ['Right', 'Left']),
      since, choice('injury', 'How it happened', ['Hit by a person or object', 'Without contact', 'Slowly, by overuse']), choice('repeat', 'Same injury before', ['First time', 'Again']),
      ...pain, text('training', 'Training now', 'Days in a week, hours in a day'), text('event', 'Next match or event, date'), limits, ...warnings, ...history],
    o: [area, look, ...touch, operation, ...jointMoves, specialTests,
      table('hops', 'Hop tests, cm', ['Single hop', 'Triple hop'], RL(), { compare: true, hint: 'Leave empty if hopping is not safe yet.' }),
      text('agility', 'T drill, figure of 8 and sport movements'), long('confidence', 'Confidence to play again', 'Fear of a new injury, motivation'), otherTests, text('gait', 'Walking and running'), reports,
      ...more('Sensation', text('dermatomes', 'Dermatomes and myotomes')), ...reflexes, ...lengths, ...more('Blood pressure, pulse and oxygen', ...vitals())],
    a: assess, p: plan('For example: jog 10 minutes without pain in 3 weeks', choice('return', 'Aim for now', ['Join training again', 'Play matches again', 'Play at the old level']))
  }
}

const titles = [['s', 'S', 'Patient says', 'What the patient says'], ['o', 'O', 'You find', 'Findings'], ['a', 'A', 'Diagnosis', 'Diagnosis'], ['p', 'P', 'Plan', 'Plan']]
const outside = [
  { key: 'r', letter: '1', short: 'The report', title: 'The other report', fields: [
    { key: 'files', label: 'Photo or PDF of the report', type: 'files', need: 'Add a photo or PDF of the report. Without the report, do a full assessment.' },
    text('outside_by', 'Who assessed the patient', 'Name of the physiotherapist or clinic', { need: 'Write who did the earlier assessment.' }),
    { key: 'outside_date', label: 'Date of that assessment', type: 'date', past: true, need: 'Enter the date of the earlier assessment.' },
    long('outside_findings', 'Main findings of the report', '', { need: 'Write the main findings of the report.' })] },
  { key: 'c', letter: '2', short: 'Your check', title: 'Short check', fields: [
    painNow, long('check_movement', 'Movement today', 'What moves well, what is limited or painful', { need: 'Write what you found when you checked the movement today.' }), ...warnings, assess[0]] }
]
export const kindTitle = (kind, a = {}) => kind === 'outside' ? 'Assessed by another physiotherapist' : `${specialities[a.speciality]?.label || 'Full'} assessment`
export const partsOf = (kind, a) => kind === 'outside' ? outside : titles.map(([key, letter, short, title]) => ({ key, letter, short, title, fields: (specialities[a.speciality] || specialities.ortho)[key] }))

// ---------------------------------------------------------------------------
// Working with answers
// ---------------------------------------------------------------------------

export const hasWarning = a => (a.warnings || []).some(x => x !== 'none')
export const fieldsOf = (part, answers) => part.fields.filter(x => !x.show || x.show(answers))
export const isEmpty = v => v == null || (Array.isArray(v) ? !v.length : typeof v === 'object' ? Object.values(v).every(isEmpty) : !String(v).trim())
// The first question that still needs an answer, or undefined.
export function firstMissing(kind, answers, only) {
  for (const part of partsOf(kind, answers)) if (!only || part.key === only) for (const field of fieldsOf(part, answers)) if (field.need && isEmpty(answers[field.key])) return { part: part.key, field: field.key, text: field.need }
}
// Answers to questions that no longer apply, for example after another speciality was chosen, are left out.
export function onlyShown(kind, answers) {
  const kept = {}
  if (kind === 'soap') kept.speciality = answers.speciality
  for (const part of partsOf(kind, answers)) for (const field of fieldsOf(part, answers)) {
    const value = answers[field.key]
    if (isEmpty(value)) continue
    kept[field.key] = field.type === 'table' ? Object.fromEntries(field.rows(answers).filter(row => !isEmpty(value[row])).map(row => [row, value[row]])) : value
    if (isEmpty(kept[field.key])) delete kept[field.key]
  }
  return kept
}

// Reception has already asked for the complaint, so nobody types it twice.
export const suggested = data => data.items.find(x => x.finished_at && x.answers.speciality)?.answers.speciality || (['Stroke or nerve problem', 'Balance or walking'].includes(data.booking?.problem) ? 'neuro' : '')
export function startAnswers(kind, data, speciality) {
  const card = data.booking, last = data.items.find(x => x.finished_at)?.answers || {}, diagnosis = data.diagnosis ? { diagnosis: data.diagnosis } : {}
  if (kind === 'outside') return diagnosis
  const kept = ['history', 'history_note', 'occupation', 'smoking', 'alcohol', 'family', 'home', 'sport', 'sport_level', 'position', 'dominant'].filter(key => !isEmpty(last[key])).map(key => [key, last[key]])
  return { speciality, ...diagnosis, ...Object.fromEntries(kept), complaint: [problemText(card?.problem, card?.body_side), card?.complaint].filter(Boolean).join(': '), area: problemAreas.includes(card?.problem) ? card.problem : last.area || '' }
}

export const columnOptions = (options, row) => typeof options === 'function' ? options(row) : options
// "12 of 15", or how the two sides compare.
export function tableNote(field, value) {
  if (field.total) { const scores = Object.values(value || {}).map(x => parseInt(x.r)).filter(Boolean); return scores.length === field.rows({}).length ? `Total ${scores.reduce((a, b) => a + b, 0)} of ${field.total}` : '' }
  if (field.compare) return Object.entries(value || {}).map(([row, x]) => [row, parseFloat(x.r), parseFloat(x.l)]).filter(([, r, l]) => r > 0 && l > 0).map(([row, r, l]) => r === l ? `${row}: both sides are equal` : `${row}: ${r < l ? 'right' : 'left'} is ${Math.round(Math.min(r, l) / Math.max(r, l) * 100)}% of the other side`).join('. ')
  return ''
}
// Answers as readable text. The page draws files and tables by itself.
export function answerText(field, value, answers = {}) {
  if (isEmpty(value)) return ''
  if (field.type === 'scale') return `${value} out of 10`
  if (field.type === 'date') return fmtDate(`${value}T00:00`)
  if (field.type === 'warnings') return value.map(x => warningSigns[x] || 'None of these').join(', ')
  if (field.type === 'files') return `${value.length} ${value.length === 1 ? 'file' : 'files'}`
  if (field.type === 'table') return Object.entries(value).filter(([, row]) => !isEmpty(row)).map(([name, row]) => `${name}: ${(field.columns(at(answers) ? answers : { area: 'Knee' })).filter(([key]) => row[key]).map(([key, label]) => `${label} ${row[key]}`).join(', ')}`).join('; ')
  return Array.isArray(value) ? value.join(', ') : String(value).trim()
}
export function changedFields(kind, before, after) {
  const all = new Map([before, after].flatMap(a => partsOf(kind, a).flatMap(part => fieldsOf(part, a))).map(field => [field.key, field]))
  return [...all.values()].filter(field => (!isEmpty(before[field.key]) || !isEmpty(after[field.key])) && JSON.stringify(before[field.key]) !== JSON.stringify(after[field.key]))
}
