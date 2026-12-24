const pad = n => String(n).padStart(2, '0')
export const toDateInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const toTimeInput = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`
export const dayStart = (offset = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset) }
export const fmtDay = v => new Date(v).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
export const fmtClock = v => new Date(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
export const fmtDate = v => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
