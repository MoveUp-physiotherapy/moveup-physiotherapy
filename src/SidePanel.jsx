import { MapPin, Phone } from 'lucide-react'

export const mapLink = address => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`

// Details beside a board or a list, on wide screens of the blue design. On smaller screens the rows themselves have everything.
// facts: [label, text, small text]. Empty facts are left out.
export default function SidePanel({ label, chips, name, onName, phone, address, facts = [], empty, children }) {
  return <aside className="side-panel no-print" aria-label={label}>{empty ? <p className="side-empty">{empty}</p> : <>
    <div className="side-chips">{chips}</div>
    <h2>{onName ? <button type="button" className="linklike" onClick={onName}>{name}</button> : name}</h2>
    {phone && <p className="side-phone">{phone}</p>}
    {(phone || address) && <div className="side-reach">
      {phone && <a className="admin-mini" href={`tel:${String(phone).replace(/[^\d+]/g, '')}`}><Phone size={16}/> Call</a>}
      {address && <a className="admin-mini" href={mapLink(address)} target="_blank" rel="noreferrer"><MapPin size={16}/> Map</a>}</div>}
    <dl>{facts.filter(x => x[1]).map(([title, text, more]) => <div key={title}><dt>{title}</dt><dd>{text}{more && <small>{more}</small>}</dd></div>)}</dl>
    <div className="side-actions">{children}</div>
  </>}</aside>
}
