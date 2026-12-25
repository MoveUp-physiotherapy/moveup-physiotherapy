import { useLook } from './lib/look'

const point = (angle, r) => `${(60 - Math.cos(angle) * r).toFixed(2)} ${(60 - Math.sin(angle) * r).toFixed(2)}`

// One piece for each visit or session: done, next and still to come.
// Blue design: a line of bars. Green design: a half circle, like the scale of a goniometer.
export default function SessionDial({ done, total, label }) {
  const look = useLook()
  const parts = Math.min(Math.max(total, 1), 30), filled = Math.min(parts, Math.round(done / Math.max(total, 1) * parts)), step = Math.PI / parts, gap = parts > 1 ? Math.min(0.07, step * 0.3) : 0
  const pieces = Array.from({ length: parts }, (_, i) => i < filled ? 'is-done' : i === filled ? 'is-next' : '')
  if (look === 'blue') return <span className="course-line" role="img" aria-label={label}><b>{done} of {total}</b>{pieces.map((kind, i) => <i key={i} className={kind}/>)}</span>
  return <svg className="dial" viewBox="0 0 120 66" role="img" aria-label={label}>
    {pieces.map((kind, i) => <path key={i} className={kind}
      d={`M${point(i * step + gap / 2, 51)}A51 51 0 0 1 ${point((i + 1) * step - gap / 2, 51)}`}/>)}
    <text x="60" y="60" textAnchor="middle">{done}<tspan>/{total}</tspan></text>
  </svg>
}
