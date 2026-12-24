import { AlertCircle, CheckCircle2, MapPin, Phone } from 'lucide-react'

const isOpen = visit => visit.status === 'requested' || visit.status === 'confirmed'
const clock = value => new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
const mapLink = address => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`

// First thing on the dashboard: today's visits, with call, map and complete in one tap.
export default function TodayVisits({ appts, patientById, busy, onOpenProfile, onComplete, onShowOpen, onSchedule }) {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const visits = appts
    .filter(visit => (isOpen(visit) || visit.status === 'completed') && new Date(visit.scheduled_start) >= start && new Date(visit.scheduled_start) < end)
    .sort((a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start))
  const done = visits.filter(visit => visit.status === 'completed').length
  const next = visits.find(visit => isOpen(visit) && new Date(visit.scheduled_end) >= now)
  const unclosed = appts.filter(visit => isOpen(visit) && new Date(visit.scheduled_end) < start).length

  return <section className="today-card" aria-labelledby="today-card-title">
    <header className="today-card-head">
      <div>
        <span>{now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        <h2 id="today-card-title">Today’s visits</h2>
      </div>
      {visits.length > 0 && <strong>{done} of {visits.length} done</strong>}
    </header>
    {visits.length > 0 && <div className="today-card-bar" aria-hidden="true"><i style={{ width: `${(done / visits.length) * 100}%` }}/></div>}
    {visits.length > 0 ? <ol>{visits.map(visit => {
      const patient = patientById.get(visit.patient_id)
      const phone = String(patient?.phone || '').replace(/[^\d+]/g, '')
      const completed = visit.status === 'completed'
      return <li key={visit.id} className={completed ? 'is-done' : visit === next ? 'is-next' : ''}>
        <time dateTime={visit.scheduled_start}>{clock(visit.scheduled_start)}{visit === next && <em>Next</em>}</time>
        <div className="today-card-who">
          {patient ? <button type="button" className="linklike" onClick={() => onOpenProfile(patient.id)}>{patient.full_name}</button> : <strong>Patient</strong>}
          <small>{visit.service_type}</small>
          <small>{visit.visit_address}</small>
        </div>
        <div className="today-card-actions">
          {completed ? <span className="today-card-done"><CheckCircle2 size={17}/> Completed</span> : <>
            {phone && <a className="admin-mini" href={`tel:${phone}`} aria-label={`Call ${patient.full_name}`}><Phone size={15}/> Call</a>}
            {visit.visit_address && visit.visit_type !== 'clinic' && <a className="admin-mini" href={mapLink(visit.visit_address)} target="_blank" rel="noreferrer" aria-label={`Open map for ${patient?.full_name || 'this visit'}`}><MapPin size={15}/> Map</a>}
            {new Date(visit.scheduled_start) <= now && <button type="button" className="admin-mini primary" onClick={() => onComplete(visit)}>Mark completed</button>}
          </>}
        </div>
      </li>
    })}</ol> : <div className="today-card-empty">
      <p>{busy ? 'Loading today’s visits…' : 'No visits are planned for today.'}</p>
      {!busy && <button type="button" className="admin-mini" onClick={onSchedule}>Add appointment</button>}
    </div>}
    {unclosed > 0 && <button type="button" className="today-card-alert" onClick={onShowOpen}>
      <AlertCircle size={16}/> {unclosed} earlier {unclosed === 1 ? 'visit is' : 'visits are'} still open. Mark completed or no-show.
    </button>}
  </section>
}
