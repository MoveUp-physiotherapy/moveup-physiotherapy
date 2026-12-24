const point = (angle, r) => `${(60 - Math.cos(angle) * r).toFixed(2)} ${(60 - Math.sin(angle) * r).toFixed(2)}`

// A half circle with one piece for each visit or session, like the scale of a goniometer.
// Green pieces are done, the yellow piece is the next one.
export default function SessionDial({ done, total, label }) {
  const parts = Math.min(Math.max(total, 1), 30), filled = Math.min(parts, Math.round(done / Math.max(total, 1) * parts)), step = Math.PI / parts, gap = parts > 1 ? Math.min(0.07, step * 0.3) : 0
  return <svg className="dial" viewBox="0 0 120 66" role="img" aria-label={label}>
    {Array.from({ length: parts }, (_, i) => <path key={i} className={i < filled ? 'is-done' : i === filled ? 'is-next' : ''}
      d={`M${point(i * step + gap / 2, 51)}A51 51 0 0 1 ${point((i + 1) * step - gap / 2, 51)}`}/>)}
    <text x="60" y="60" textAnchor="middle">{done}<tspan>/{total}</tspan></text>
  </svg>
}
