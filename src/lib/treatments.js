// The one list of diagnoses and treatments, used by the admin app, the public booking form and worker.js.
// A treatment is listed under a diagnosis only when the linked source names it for that diagnosis (pages read on 24 Dec 2026).
// Only names are used here. The text, videos and programmes on those sites belong to them.
// Electrotherapy is left out for low back pain and sciatica (NICE NG59 advises against it), and manual therapy for
// hip and knee osteoarthritis (guidance quoted by E3 Rehab advises against massage there).
// A treatment name must not contain ", " because a visit stores its treatments joined with it.

const T = {
  assess: 'Assessment',
  strength: 'Strengthening exercises',
  mobility: 'Mobility and stretching',
  exercise: 'General exercise programme',
  aerobic: 'Walking and aerobic exercise',
  manual: 'Manual therapy',
  tens: 'Electrical stimulation for pain (TENS)',
  heatIce: 'Heat or ice therapy',
  advice: 'Advice and home exercises',
  core: 'Core strengthening',
  nerve: 'Nerve mobility exercises',
  posture: 'Posture training',
  tendon: 'Progressive tendon loading',
  brace: 'Taping or brace support',
  balance: 'Balance training',
  gait: 'Gait (walking pattern) training',
  running: 'Running technique training',
  sport: 'Return to sport training',
  swelling: 'Swelling control',
  daily: 'Daily activity training',
  transfers: 'Bed mobility training',
  arm: 'Arm function training',
  wheelchair: 'Wheelchair skills training',
  position: 'Positioning',
  face: 'Facial exercises',
  reposition: 'Repositioning manoeuvre',
  vestibular: 'Inner ear (vestibular) exercises',
  breathing: 'Breathing exercises',
  pelvic: 'Pelvic floor exercises'
}

const source = (label, base) => path => ({ label, url: base + path })
const e3 = source('E3 Rehab', 'https://e3rehab.com/')
const prehab = source('Prehab', 'https://theprehabguys.com/')
const apta = source('American Physical Therapy Association', 'https://www.choosept.com/guide/physical-therapy-guide-')
const mgb = source('Mass General Brigham protocol, by phase', 'https://www.massgeneralbrigham.org/content/dam/unified-xwalk/pdf/patient-education/english/rehabilitation-protocol-for-')
const lahey = source('Lahey Hospital protocol, by phase', 'https://lahey.org/-/media/files/lhmc/orthopedics/spine/')
const sciGuideline = source('Australian and New Zealand guideline', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12413318/')
const sciNews = source('Australian Physiotherapy Association', 'https://australian.physio/node/3851')
const eular = source('EULAR recommendations', 'https://abdn.elsevierpure.com/en/publications/eular-revised-recommendations-for-the-management-of-fibromyalgia/')

// [diagnosis, [source, treatments named there], ...]
export const diagnosisGroups = [
  { label: 'Back and neck', items: [
    ['Low back pain', [prehab('blog/best-low-back-exercises/'), [T.core, T.strength, T.mobility]], [e3('low-back-pain-rehab/'), [T.aerobic, T.daily, T.advice]], [apta('low-back-pain'), [T.manual]]],
    ['Sciatica (lumbar radiculopathy)', [e3('sciatica/'), [T.nerve, T.core, T.strength, T.aerobic]], [apta('lumbar-radiculopathy-sciatica'), [T.mobility, T.heatIce]]],
    ['Lumbar disc herniation', [apta('herniated-disk'), [T.core, T.strength, T.mobility, T.aerobic, T.posture, T.heatIce, T.advice]]],
    ['Lumbar spinal stenosis', [e3('lumbarstenosis/'), [T.strength, T.core, T.aerobic]], [apta('spinal-stenosis'), [T.mobility, T.manual, T.posture]]],
    ['Spondylolisthesis', [e3('spondylolisthesis/'), [T.core, T.strength, T.sport]]],
    ['Neck pain', [prehab('prehab-your-neck-pain/'), [T.strength, T.mobility, T.manual]], [apta('neck-pain'), [T.posture, T.tens, T.heatIce, T.advice]]],
    ['Cervical spondylosis', [apta('osteoarthritis-of-spine'), [T.exercise, T.mobility, T.manual, T.daily, T.balance, T.brace]]],
    ['Cervical radiculopathy', [prehab('prehab-your-neck-pain/'), [T.nerve]], [apta('cervical-radiculopathy'), [T.strength, T.mobility, T.manual, T.posture, T.daily]]],
    ['Ankylosing spondylitis', [apta('ankylosing-spondylitis'), [T.posture, T.mobility, T.strength, T.aerobic, T.breathing, T.advice]]]
  ] },
  { label: 'Shoulder', items: [
    ['Frozen shoulder', [e3('frozenshoulder/'), [T.mobility, T.strength, T.daily, T.advice]], [apta('frozen-shoulder-adhesive-capsulitis'), [T.manual, T.heatIce]]],
    ['Rotator cuff pain or tear', [e3('rotator-cuff-tear-rehab/'), [T.strength, T.mobility]], [apta('rotator-cuff-tear'), [T.manual, T.sport, T.tens, T.heatIce]]],
    ['Shoulder impingement', [prehab('exercises-for-shoulder-impingement/'), [T.strength, T.mobility]]],
    ['Shoulder dislocation', [apta('shoulder-dislocation-overview'), [T.mobility, T.strength, T.manual, T.brace, T.sport, T.heatIce]]]
  ] },
  { label: 'Elbow, wrist and hand', items: [
    ['Tennis elbow', [e3('tennis-elbow-rehab/'), [T.tendon, T.strength, T.brace, T.advice]]],
    ['Golfer’s elbow', [e3('golfers-elbow-rehab/'), [T.tendon, T.strength, T.brace, T.advice]]],
    ['Carpal tunnel syndrome', [apta('carpal-tunnel-syndrome'), [T.brace, T.mobility, T.strength, T.heatIce, T.advice]]],
    ['De Quervain’s tendinitis', [apta('de-quervains-tendinitis'), [T.brace, T.mobility, T.strength, T.manual, T.daily, T.advice]]]
  ] },
  { label: 'Hip and thigh', items: [
    ['Hip osteoarthritis', [e3('hip-osteoarthritis/'), [T.strength, T.aerobic]]],
    ['Hip bursitis (lateral hip pain)', [e3('lateralhippain/'), [T.strength, T.tendon, T.balance, T.daily]]],
    ['Groin strain', [e3('groin-pain-rehab/'), [T.strength, T.core, T.sport, T.advice]]],
    ['Hamstring strain', [e3('hamstring-strain/'), [T.strength, T.mobility, T.sport]]],
    ['Quadriceps strain', [e3('quads/'), [T.strength, T.sport, T.advice]]]
  ] },
  { label: 'Knee', items: [
    ['Knee osteoarthritis', [e3('knee-osteoarthritis/'), [T.strength, T.aerobic, T.balance, T.advice]], [apta('osteoarthritis-of-knee'), [T.mobility, T.brace]]],
    ['Patellofemoral pain (runner’s knee)', [e3('pfp/'), [T.strength, T.advice]]],
    ['Patellar tendinopathy', [e3('patellartendinopathy/'), [T.tendon, T.strength, T.sport]]],
    ['Meniscus tear', [e3('meniscus-tears/'), [T.mobility, T.strength, T.balance, T.sport]]],
    ['ACL injury (without surgery)', [e3('acl-rehab/'), [T.swelling, T.mobility, T.strength, T.gait, T.balance, T.aerobic, T.sport]]],
    ['MCL sprain', [e3('mcl-injury/'), [T.swelling, T.mobility, T.strength, T.balance, T.brace, T.sport]]],
    ['IT band syndrome', [e3('itband/'), [T.strength, T.running]]]
  ] },
  { label: 'Ankle and foot', items: [
    ['Ankle sprain', [e3('lateral-ankle-sprain-rehab/'), [T.swelling, T.mobility, T.strength, T.balance, T.brace, T.sport]]],
    ['Achilles tendinopathy', [e3('achilles-tendinopathy/'), [T.tendon, T.strength, T.sport, T.advice]]],
    ['Plantar fasciitis (heel pain)', [e3('plantar-fasciitis-rehab/'), [T.strength, T.mobility, T.brace, T.advice]], [apta('plantar-fasciitis'), [T.gait, T.heatIce]]],
    ['Shin splints', [e3('shinsplints/'), [T.strength, T.running, T.sport, T.advice]]],
    ['Calf strain', [apta('calf-strain'), [T.mobility, T.strength, T.manual, T.heatIce, T.daily, T.advice]]]
  ] },
  { label: 'After surgery or fracture', items: [
    ['After ACL reconstruction', [e3('acl-rehab/'), [T.swelling, T.mobility, T.strength, T.gait, T.balance, T.aerobic, T.sport]], [mgb('acl.pdf'), []]],
    ['After meniscus repair', [mgb('meniscus-repair.pdf'), [T.swelling, T.mobility, T.strength, T.balance, T.aerobic, T.sport]]],
    ['After knee replacement', [e3('total-knee-replacement-rehabilitation/'), [T.mobility, T.strength, T.gait, T.daily, T.aerobic, T.swelling, T.advice]], [apta('total-knee-replacement'), [T.balance]]],
    ['After hip replacement', [e3('totalhipreplacement/'), [T.strength, T.aerobic]], [apta('total-hip-replacement-arthroplasty'), [T.gait, T.mobility, T.balance, T.daily, T.heatIce]]],
    ['After rotator cuff repair', [mgb('rotator-cuff-tear-large-to-massive-tear.pdf'), [T.mobility, T.strength, T.manual, T.tens, T.heatIce, T.advice]]],
    ['After shoulder replacement', [mgb('total-shoulder-arthroplasty-and-hemi.pdf'), [T.mobility, T.strength, T.swelling, T.daily, T.advice]]],
    ['After spinal fusion surgery', [lahey('lhmc-rehab-protocol-post-op-lumbar-spinal-fusion.pdf'), [T.aerobic, T.core, T.strength, T.mobility, T.balance, T.manual, T.transfers, T.advice]]],
    ['Ankle fracture', [apta('ankle-fracture'), [T.swelling, T.mobility, T.strength, T.gait, T.manual, T.daily, T.advice]]],
    ['Thigh bone (femur) fracture', [apta('femur-fracture'), [T.strength, T.exercise, T.manual, T.brace, T.tens, T.heatIce]]],
    ['Shoulder (upper arm) fracture', [apta('proximal-humerus-fractures'), [T.mobility, T.strength, T.manual, T.daily]]],
    ['Wrist fracture', [apta('wrist-fracture'), [T.mobility, T.strength, T.manual, T.balance, T.tens, T.heatIce]]]
  ] },
  { label: 'Brain and nerves', items: [
    ['Stroke', [apta('stroke'), [T.gait, T.balance, T.strength, T.arm, T.daily, T.position, T.brace]]],
    ['Parkinson’s disease', [apta('parkinson-disease'), [T.gait, T.balance, T.strength, T.mobility, T.aerobic, T.daily]]],
    ['Multiple sclerosis', [apta('multiple-sclerosis'), [T.strength, T.mobility, T.manual, T.breathing, T.advice]]],
    ['Spinal cord injury', [sciGuideline(''), [T.strength, T.mobility, T.aerobic, T.wheelchair]], [sciNews(''), [T.gait, T.breathing]]],
    ['Traumatic brain injury', [apta('traumatic-brain-injury'), [T.balance, T.strength, T.mobility, T.daily, T.position, T.advice]]],
    ['Guillain-Barré syndrome', [apta('guillain-barre-syndrome'), [T.strength, T.mobility, T.gait, T.balance, T.aerobic, T.position, T.manual]]],
    ['Cerebral palsy', [apta('cerebral-palsy'), [T.exercise, T.manual, T.position, T.brace, T.daily, T.advice]]],
    ['Bell’s palsy', [apta('bells-palsy'), [T.face, T.advice]]],
    ['Peripheral neuropathy', [apta('peripheral-neuropathy'), [T.balance, T.nerve, T.aerobic, T.brace, T.advice]]]
  ] },
  { label: 'Balance, age and general health', items: [
    ['Balance problems or falls', [apta('balance-problems'), [T.balance, T.vestibular, T.strength, T.mobility, T.posture, T.advice]]],
    ['Vertigo (BPPV)', [apta('benign-paroxysmal-positional-vertigo-bppv'), [T.reposition, T.balance]]],
    ['General weakness or frailty', [apta('frailty'), [T.strength, T.balance, T.aerobic, T.mobility, T.advice]]],
    ['Osteoporosis', [apta('osteoporosis'), [T.strength, T.balance, T.posture, T.manual, T.advice]]],
    ['Rheumatoid arthritis', [apta('rheumatoid-arthritis'), [T.mobility, T.strength, T.exercise, T.heatIce, T.tens]]],
    ['Chronic pain', [apta('chronic-pain'), [T.strength, T.mobility, T.manual, T.posture, T.advice]]],
    ['Fibromyalgia', [eular(''), [T.exercise, T.advice]], [apta('fibromyalgia'), [T.manual, T.tens]]],
    ['COPD or breathing difficulty', [apta('chronic-obstructive-pulmonary-disease-copd'), [T.breathing, T.aerobic, T.strength, T.balance]]],
    ['After childbirth (postpartum)', [prehab('blog/post-partum-exercises/'), [T.pelvic, T.breathing, T.core, T.strength]]]
  ] }
].map(group => ({ ...group, items: group.items.map(([name, ...sources]) => ({
  name,
  sources: sources.map(([link, treatments]) => ({ ...link, treatments })),
  treatments: [T.assess, ...sources.flatMap(([, treatments]) => treatments)]
})) }))

const byName = new Map(diagnosisGroups.flatMap(group => group.items).map(item => [item.name, item]))
// For a diagnosis that staff type themselves there is no linked source, so the therapist decides.
const generalTreatments = [T.assess, T.advice, T.strength, T.mobility, T.balance, T.gait, T.manual]

export const isListedDiagnosis = name => byName.has(name)
export const sourcesFor = diagnosis => byName.get(diagnosis)?.sources || []
// Before an assessment there is no diagnosis, so the visit can only be an assessment.
export const treatmentsFor = diagnosis => byName.get(diagnosis)?.treatments || (diagnosis ? generalTreatments : [T.assess])

// A visit keeps its treatments as readable text in appointments.service_type.
export const splitTreatments = text => String(text || '').split(', ').filter(Boolean)
export const joinTreatments = names => names.join(', ')

// Typed text can hold several treatments. The comma separates them, as in the stored text.
export const parseTyped = text => text.split(',').map(name => name.trim().replace(/\s+/g, ' ')).filter(Boolean)

// The public website groups the same names under MoveUp's four areas of care. The area titles are
// also the values of older bookings and visits, so they must stay valid.
export const treatmentAreas = [
  { id: 'msk', title: 'Musculoskeletal physiotherapy', group: 'Pain and joints', other: 'Other pain or joint problem',
    conditions: ['Low back pain', 'Sciatica (lumbar radiculopathy)', 'Neck pain', 'Cervical spondylosis', 'Frozen shoulder', 'Rotator cuff pain or tear', 'Tennis elbow', 'Hip osteoarthritis', 'Knee osteoarthritis', 'Plantar fasciitis (heel pain)'] },
  { id: 'postop', title: 'Post-operative rehabilitation', group: 'After surgery or fracture', other: 'Other surgery or injury',
    conditions: ['After knee replacement', 'After hip replacement', 'After ACL reconstruction', 'After rotator cuff repair', 'After shoulder replacement', 'After spinal fusion surgery', 'Ankle fracture', 'Wrist fracture'] },
  { id: 'neuro', title: 'Neurological rehabilitation', group: 'Movement and balance', other: 'Other movement or balance problem',
    conditions: ['Stroke', 'Parkinson’s disease', 'Multiple sclerosis', 'Spinal cord injury', 'Balance problems or falls'] },
  { id: 'sports', title: 'Sports physiotherapy', group: 'Sports injuries', other: 'Other sports injury',
    conditions: ['Ankle sprain', 'ACL injury (without surgery)', 'Meniscus tear', 'Patellofemoral pain (runner’s knee)', 'Hamstring strain', 'Achilles tendinopathy', 'Shin splints'] }
]

export const bookingChoices = treatmentAreas.flatMap(area => [...area.conditions, area.title])

// Written by hand by the owner or a therapist: not in the list above, and not a service name of older visits.
const listedNames = new Set([...diagnosisGroups.flatMap(group => group.items).flatMap(item => item.treatments), ...generalTreatments, ...bookingChoices])
export const isHandWritten = name => !listedNames.has(name)
// Hand-written treatments stay when the diagnosis changes, because only the therapist can judge them.
export const suitsDiagnosis = (name, diagnosis) => isHandWritten(name) || treatmentsFor(diagnosis).includes(name)
