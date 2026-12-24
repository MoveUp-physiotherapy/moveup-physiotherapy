import { useEffect, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { supabase } from './lib/supabase'
import { hoursText } from './lib/attendance'
import { fmtDate, plural } from './lib/analytics'
import { useTableCards } from './lib/useTableCards'
import { BarTable } from './AnalyticsCharts'

// [field, name, what it counts, only at the clinic]
const measures = [
  ['treatment_minutes', 'Treatment hours', 'Planned length of the completed visits in this period.'],
  ['completed', 'Completed visits', 'Visits marked completed in this period.'],
  ['patients', 'Patients treated', 'Different patients with a completed visit in this period.'],
  ['visits', 'Appointments', 'All visits in this period, without the cancelled ones.'],
  ['next_minutes', 'Booked for the next 7 days', 'Planned length of the open visits in the next 7 days, whatever period is chosen.'],
  ['assigned_patients', 'Assigned patients', 'Patients assigned to this person today. It is the same number for the clinic and for home visits.'],
  ['clinic_minutes', 'Clinic hours', 'Time In to Time Out in this period. A shift without Time Out is not counted.', true]
]
const isTime = field => field.endsWith('_minutes')

// Clinic work and home visits are separate records. A person with both roles is in both lists.
export default function AnalyticsTeam({ from, to, reloadKey }) {
  useTableCards()
  const [place, setPlace] = useState('clinic')
  const [chosen, setChosen] = useState('treatment_minutes')
  const [rows, setRows] = useState(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let current = true
    supabase.rpc('team_workload', { p_from: from, p_to: to }).then(({ data, error }) => {
      if (!current) return
      if (error) setNotice(`Could not load: ${error.message}`); else { setNotice(''); setRows(data) }
    })
    return () => { current = false }
  }, [from, to, reloadKey])

  const list = measures.filter(([, , , clinicOnly]) => !clinicOnly || place === 'clinic')
  const [field, label, meaning] = list.find(([name]) => name === chosen) || list[0]
  const people = (rows || []).filter(row => row.place === place)
  const missing = people.filter(row => row.missing_time_out > 0)
  return <>
    <div className="activity-views" role="group" aria-label="Place"><button type="button" aria-pressed={place === 'clinic'} onClick={() => setPlace('clinic')}>Clinic</button><button type="button" aria-pressed={place === 'home'} onClick={() => setPlace('home')}>Home visits</button></div>
    {notice && <div className="admin-notice" role="status"><AlertCircle size={16}/>{notice}</div>}
    {!rows ? !notice && <div className="desk-empty">Loading…</div> : !people.length ? <div className="desk-empty">{place === 'clinic' ? 'No clinic work' : 'No home visits'} from {fmtDate(from)} to {fmtDate(to)}.</div> : <>
      <div className="analytics-filters"><label>Compare<select value={field} onChange={e => setChosen(e.target.value)}>{list.map(([name, text]) => <option key={name} value={name}>{text}</option>)}</select></label></div>
      <BarTable key={`${place}${field}`} title={label} first="Therapist" rows={[...people].sort((a, b) => b[field] - a[field] || a.name.localeCompare(b.name))} columns={[[field, isTime(field) ? 'Hours' : 'Number']]} format={isTime(field) ? { [field]: hoursText } : {}} note={meaning}/>
      {missing.length > 0 && <div className="admin-notice"><AlertCircle size={16}/>Time Out is missing for {missing.map(row => `${row.name} (${plural(row.missing_time_out, 'shift')})`).join(', ')}. You can correct the hours in Attendance.</div>}
      <h2 className="rep-h">All numbers</h2>
      <div className="admin-table-wrap team-numbers"><table className="admin-table"><thead><tr><th>Therapist</th><th>Appointments</th><th>Completed</th><th>Still open</th><th>No-show</th><th>Cancelled</th><th>Patients treated</th><th>Treatment hours</th>{place === 'clinic' && <th>Clinic hours</th>}<th>Next 7 days</th></tr></thead><tbody>
        {people.map(row => <tr key={row.id}><td><strong>{row.name}</strong></td><td>{row.visits}</td><td>{row.completed}</td><td>{row.open}</td><td>{row.no_show}</td><td>{row.cancelled}</td><td>{row.patients}</td><td>{hoursText(row.treatment_minutes)}</td>{place === 'clinic' && <td>{hoursText(row.clinic_minutes)}</td>}<td>{plural(row.next_visits, 'visit')}<small>{hoursText(row.next_minutes)}</small></td></tr>)}</tbody></table></div>
    </>}
  </>
}
