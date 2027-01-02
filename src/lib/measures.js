import { bodyAreas } from './assessment'

// Measures that can be repeated. The database has the same kinds, with the unit and the limits, in measure_rule.
// Only names, units and usual methods are here. No questionnaire text: for Berg and Barthel, only the total is written.
// less: a smaller number is better. No other judgement is made, because normal values depend on the person and the method.
const kinds = {
  pain: { unit: '/10', low: 0, high: 10, less: true }, rom: { unit: '°', low: -60, high: 200 }, strength: { unit: '/5', low: 0, high: 5 }
}
const tests = [
  { key: 'walk6', name: '6-minute walk', unit: ' m', low: 0, high: 1500, method: 'Distance walked in 6 minutes' },
  { key: 'walk10', name: '10-metre walk', unit: ' s', low: 0, high: 600, less: true, method: 'Time to walk 10 metres' },
  { key: 'tug', name: 'Timed up and go', unit: ' s', low: 0, high: 600, less: true, method: 'Stand up, walk 3 metres, turn, come back and sit' },
  { key: 'chair30', name: 'Chair stands in 30 seconds', unit: ' times', low: 0, high: 100, method: 'Full stands in 30 seconds, arms crossed' },
  { key: 'onefoot', name: 'Standing on one foot', unit: ' s', low: 0, high: 600, sides: true, method: 'Eyes open' },
  { key: 'berg', name: 'Berg balance, total', unit: '/56', low: 0, high: 56, method: 'Total score' },
  { key: 'barthel', name: 'Barthel index, total', unit: '/100', low: 0, high: 100, method: 'Total score' },
  { key: 'grip', name: 'Grip strength', unit: ' kg', low: 0, high: 150, sides: true, method: 'Hand dynamometer' },
  { key: 'floor', name: 'Fingertips to floor', unit: ' cm', low: -40, high: 150, less: true, method: 'Bending forward, knees straight' },
  ...['Single hop', 'Triple hop'].map(name => ({ key: `hop:${name}`, name, unit: ' cm', low: 0, high: 1500, sides: true, method: 'Distance' })),
  ...['Upper arm', 'Forearm', 'Thigh', 'Knee', 'Calf', 'Ankle'].map(place => ({ key: `girth:${place}`, name: `Girth, ${place.toLowerCase()}`, unit: ' cm', low: 0, high: 250, sides: true, method: 'Tape' })),
  { key: 'spo2', name: 'Oxygen, SpO2', unit: '%', low: 0, high: 100, method: 'At rest' }
]
const pain = { key: 'pain', name: 'Pain', method: '0 is no pain, 10 is the worst', ...kinds.pain }
const joints = ['Shoulder', 'Elbow', 'Wrist and hand', 'Hip', 'Knee', 'Ankle and foot'] // the rows of the neuro form
const move = (area, name, way, sides) => ({ key: `rom:${area}:${name}:${way}`, name: `${area}, ${name.toLowerCase()}${way === 'Passive' ? ', passive' : ''}`, area, sides, method: way, ...kinds.rom })
const power = (area, name, sides) => ({ key: name ? `strength:${area}:${name}` : `strength:${area}`, name: `${area}${name ? `, ${name.toLowerCase()}` : ''}, strength`, area, sides, method: 'MRC grade', ...kinds.strength })

// What can be added to the form, in groups.
export const groups = [
  { label: 'General', items: [{ key: 'pain', label: 'Pain', list: [pain] }, ...tests.map(x => ({ key: x.key, label: x.name, list: [x] }))] },
  { label: 'Movement, in degrees', items: bodyAreas.map(x => ({ key: `rom:${x.name}`, label: `${x.name}, movement`, list: x.moves.map(name => move(x.name, name, 'Active', x.sides)) })) },
  { label: 'Movement by the therapist (passive)', items: bodyAreas.map(x => ({ key: `prom:${x.name}`, label: `${x.name}, passive movement`, list: x.moves.map(name => move(x.name, name, 'Passive', x.sides)) })) },
  { label: 'Strength, 0 to 5', items: [...bodyAreas.map(x => ({ key: `str:${x.name}`, label: `${x.name}, strength`, list: x.moves.map(name => power(x.name, name, x.sides)) })), { key: 'joints', label: 'All joints, strength (neuro)', list: joints.map(name => power(name, '', true)) }] }
]
export const allMeasures = new Map(groups.flatMap(x => x.items.flatMap(item => item.list)).map(x => [x.key, x]))
const order = [...allMeasures.keys()]
export const byOrder = (a, b) => order.indexOf(a) - order.indexOf(b)

// Only a plain number counts. "0-90" and "0 to 90" mean a movement from 0, so 90. A written unit or total must be the
// one of this measure: 15/20 is not a Barthel of 15 out of 100. Anything else stays only in the assessment.
const written = { '°': ['°', 'degrees', 'degree', 'deg'], m: ['m', 'metres', 'meters'], s: ['s', 'sec', 'seconds'], times: ['times'] }
export function numberIn(text, def) {
  const found = /^(?:0\s*°?\s*(?:-|–|to)\s*)?(-?\d{1,4}(?:\.\d{1,2})?)\s*(\D*|\/\s*\d+)$/i.exec(String(text ?? '').trim()), unit = def.unit.trim()
  if (!found || (found[2] && !(written[unit] || [unit]).includes(found[2].replace(/\s/g, '').toLowerCase()))) return null
  const n = Number(found[1])
  return n >= def.low && n <= def.high ? n : null
}

function fromAssessment({ at, by, answers: a }) {
  const found = [], add = (key, side, value) => { const def = allMeasures.get(key), n = def ? numberIn(value, def) : null; if (n != null) found.push({ key, side, value: n, at, by, from: 'Assessment' }) }
  add('pain', null, a.pain_now)
  const area = bodyAreas.find(x => x.name === a.area)
  if (area) for (const name of area.moves) {
    const m = a.moves?.[name] || {}, s = a.strength?.[name] || {}
    if (area.sides) { for (const [side, k] of [['right', 'r'], ['left', 'l']]) { add(`rom:${area.name}:${name}:Active`, side, m[`a${k}`]); add(`rom:${area.name}:${name}:Passive`, side, m[`p${k}`]); add(`strength:${area.name}:${name}`, side, s[k]) } }
    else { add(`rom:${area.name}:${name}:Active`, null, m.ar); add(`rom:${area.name}:${name}:Passive`, null, m.pr); add(`strength:${area.name}:${name}`, null, s.r) }
  }
  for (const [table, key] of [['power', name => `strength:${name}`], ['hops', name => `hop:${name}`]]) for (const [name, row] of Object.entries(a[table] || {})) { add(key(name), 'right', row?.r); add(key(name), 'left', row?.l) }
  for (const key of ['walk6', 'berg', 'barthel', 'spo2']) add(key, null, a[key])
  return found
}

// One line for each measure and side, with all its values from the oldest to the newest.
// since: leaves out what was measured before that moment.
export function measureLines(data, since) {
  const all = [...data.assessments.flatMap(fromAssessment), ...data.notes.map(x => ({ key: 'pain', side: null, value: Number(x.pain), at: x.at, by: x.by, from: 'Visit note' })),
    ...data.measured.filter(x => allMeasures.has(x.key)).map(x => ({ ...x, value: Number(x.value), from: 'Measured' }))].filter(x => !since || new Date(x.at) >= new Date(since))
  const lines = new Map()
  for (const x of all) { const id = `${x.key}|${x.side || ''}`; lines.set(id, [...(lines.get(id) || []), x]) }
  return [...lines].map(([id, values]) => ({ id, key: values[0].key, side: values[0].side, def: allMeasures.get(values[0].key), values: values.sort((a, b) => new Date(a.at) - new Date(b.at)) }))
    .sort((a, b) => byOrder(a.key, b.key) || (a.side === 'left') - (b.side === 'left'))
}
const round = n => Math.round(n * 100) / 100
export const withUnit = (def, value) => `${round(value)}${def.unit}`
export function changeText(line) {
  const n = round(line.values.at(-1).value - line.values[0].value)
  return n === 0 ? 'No change' : `${n > 0 ? '+' : '−'}${Math.abs(n)}${/^\//.test(line.def.unit) ? '' : line.def.unit}`
}
export const sideText = side => side === 'right' ? 'Right' : side === 'left' ? 'Left' : ''
