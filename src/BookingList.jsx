import { useState } from 'react'
import RowMenu from './RowMenu'
import SidePanel from './SidePanel'
import Pager from './Pager'
import { useLook } from './lib/look'
import { callText, isDue, problemText } from './lib/bookings'
import { fmtDay } from './lib/dates'
import { matchesSearch } from './lib/search'

// waiting: { count, view }, the waiting list as another part of this page.
// The call list. open: people who still need a call or an appointment. dismissed: only the owner gets these.
export default function BookingList({ open, dismissed, search, busy, onAppointment, onCallLater, onDismiss, canBook, canLead, waiting }) {
  const [view, setView] = useState('due')
  const [picked, setPicked] = useState(null)
  const blue = useLook() === 'blue'
  const groups = { due: open.filter(isDue), later: open.filter(x => !isDue(x)), ...(dismissed && { dismissed }) }
  const labels = { due: 'To call today', later: 'Call later', dismissed: 'Dismissed' }
  // A search looks through every open person, whatever the day.
  const rows = (search ? [...open, ...(dismissed || [])] : groups[view] || [])
    .filter(x => matchesSearch(search, x.patient_name, x.phone, x.area, x.service, x.notes))
    .sort((a, b) => view === 'later' && !search ? (a.call_back_on < b.call_back_on ? -1 : 1) : 0)
  const isOpen = row => open.includes(row)
  const statusOf = x => isOpen(x) ? <span className={`admin-status ${isDue(x) ? 'requested' : 's-scheduled'}`}>{callText(x)}</span> : <span className="admin-status cancelled">Dismissed</span>
  const actionsOf = x => isOpen(x) && (canBook || canLead) && <div className="appt-actions">
      {canBook && <button type="button" className="admin-mini primary" onClick={() => onAppointment(x)}>Set appointment</button>}
      {canLead && <button type="button" className="admin-mini" onClick={() => onCallLater(x)}>Call later</button>}
      {canLead && <RowMenu label={x.patient_name} items={[{ label: 'Dismiss', danger: true, onClick: () => onDismiss(x) }]}/>}
    </div>
  // Blue design, wide screen: the details of one person stand beside the list. Pressing a row changes the person.
  const shown = blue && (rows.find(x => x.id === picked) || rows[0])

  return <>
    {!search && <div className="stage-bar" role="group" aria-label="Which bookings">{Object.keys(groups).map(key =>
      <button key={key} type="button" aria-pressed={view === key} className={view === key ? 'stage-chip on' : 'stage-chip'} onClick={() => setView(key)}>{labels[key]} <b>{groups[key].length}</b></button>)}{waiting && <button type="button" aria-pressed={view === 'waiting'} className={view === 'waiting' ? 'stage-chip on' : 'stage-chip'} onClick={() => setView('waiting')}>Waiting list <b>{waiting.count}</b></button>}</div>}
    {view === 'waiting' && !search ? waiting.view : <div className="beside"><div><div className="admin-table-wrap"><table className="admin-table booking-list">
      <thead><tr><th>Name</th><th>Problem</th><th>Area</th><th>Call</th><th>Came from</th><th>Action</th></tr></thead>
      <tbody>{rows.map(x => <tr key={x.id} className={shown === x ? 'is-shown' : ''} onClick={blue ? () => setPicked(x.id) : undefined}>
        <td>{blue ? <button type="button" className="linklike" aria-pressed={shown === x}>{x.patient_name}</button> : <strong>{x.patient_name}</strong>}<small><a href={`tel:${x.phone}`}>{x.phone}</a></small></td>
        <td>{problemText(x.service, x.body_side)}{x.notes && <small>{x.notes}</small>}</td>
        <td>{x.area || '—'}</td>
        <td>{statusOf(x)}
          {isOpen(x) && x.patient_id ? <small>First visit did not happen</small> : x.preferred_date && <small>Asked for {fmtDay(`${x.preferred_date}T00:00`)}</small>}</td>
        <td>{x.source === 'clinic' ? 'Added by the clinic' : 'Website'}<small>{fmtDay(x.created_at)}</small></td>
        <td>{actionsOf(x) || '—'}</td>
      </tr>)}{!rows.length && <tr><td colSpan="6" className="admin-empty">{busy ? 'Loading bookings…' : search ? 'Nobody matches this search.' : view === 'due' ? 'Nobody to call today. Press New booking when somebody calls.' : view === 'later' ? 'No calls planned for later.' : 'Nobody was dismissed.'}</td></tr>}</tbody>
    </table></div><Pager count={rows.length} reset={`${view} ${search}`}/></div>
    {shown && <SidePanel label="Booking details" name={shown.patient_name} phone={shown.phone} chips={statusOf(shown)}
      facts={[['Problem', problemText(shown.service, shown.body_side)], ['In the patient’s words', shown.notes], ['Area', shown.area], ['Asked for', shown.preferred_date && fmtDay(`${shown.preferred_date}T00:00`)],
        ['Came from', shown.source === 'clinic' ? 'Added by the clinic' : 'Website', fmtDay(shown.created_at)], ['First visit', isOpen(shown) && shown.patient_id && 'Did not happen']]}>{actionsOf(shown)}</SidePanel>}</div>}
  </>
}
