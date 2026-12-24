import { useState } from 'react'
import { Printer } from 'lucide-react'
import PatientSearchSelect from './PatientSearchSelect'
import { chargeText, courseOn, inCourse, isCharged, methodLabels, money, numberSessions, numberText, patientNo, progressOn, settleSessions } from './lib/billing'
import { fmtClock, toDateInput } from './lib/dates'

const fmtDate = value => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const dayOf = value => toDateInput(new Date(value))
const localDay = value => new Date(`${value}T00:00:00`)

// One patient's treatment history for printing or "Save as PDF". The patient reads this paper: no tips or staff notes inside .session-report.
// start: { patientId, from, to }, from and to may be empty.
export default function SessionReport({ start, clinicName, settings, patients, sessions, plans, payments, appts, staffById, diagnosisOf }) {
  const today = toDateInput(new Date())
  const mine = (rows, id) => rows.filter(row => row.patient_id === id)
  const courseStart = id => {
    const course = courseOn(mine(plans, id), today)
    const first = mine(sessions, id).filter(row => inCourse(course, row)).map(row => dayOf(row.session_date)).sort()[0]
    return first || course.from || today
  }
  const [patientId, setPatientId] = useState(start.patientId)
  const [from, setFrom] = useState(start.from || (start.patientId ? courseStart(start.patientId) : today))
  const [to, setTo] = useState(start.to || today)
  const [showMoney, setShowMoney] = useState(true)
  const [showDiagnosis, setShowDiagnosis] = useState(false)

  const patient = patients.find(row => row.id === patientId)
  const choose = id => { setPatientId(id); if (id) { setFrom(courseStart(id)); setTo(today) } }
  const all = mine(sessions, patientId), paid = mine(payments, patientId).filter(row => row.status === 'completed')
  const inPeriod = value => dayOf(value) >= from && dayOf(value) <= to
  const rows = all.filter(row => inPeriod(row.session_date)).sort((a, b) => new Date(a.session_date) - new Date(b.session_date))
  const receipts = paid.filter(row => inPeriod(row.payment_date)).sort((a, b) => new Date(a.payment_date) - new Date(b.payment_date))
  const numbers = numberSessions(all, mine(plans, patientId)), settled = settleSessions(all, paid)
  const progress = progressOn(all, mine(plans, patientId), to < today ? to : today)
  const sum = (list, key) => list.reduce((total, row) => total + Number(row[key] || 0), 0)
  const charged = sum(rows.filter(row => isCharged(row.billing_status)), 'session_charge')
  const balance = sum(all.filter(row => isCharged(row.billing_status)), 'session_charge') - sum(paid, 'amount')
  const diagnosis = diagnosisOf(patientId)

  function print() {
    // The browser offers the page title as the name of the PDF file.
    const title = document.title
    document.title = `Session report ${patientNo(patient)} ${from === to ? from : `${from} to ${to}`}`
    window.addEventListener('afterprint', () => { document.title = title }, { once: true })
    window.print()
  }

  return <>
    <div className="admin-toolbar rep-filters no-print">
      <div className="report-patient-filter"><span>Patient</span><PatientSearchSelect patients={patients} value={patientId} onChange={choose}/></div>
      <label>From<input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)}/></label>
      <label>To<input type="date" value={to} min={from} onChange={e => e.target.value && setTo(e.target.value)}/></label>
      <button type="button" className="admin-mini primary" onClick={print} disabled={!patient}><Printer size={16}/> Print or save PDF</button>
    </div>
    {patient && <div className="report-options no-print">
      <label><input type="checkbox" checked={showMoney} onChange={e => setShowMoney(e.target.checked)}/> Show charges and payments</label>
      {diagnosis && <label><input type="checkbox" checked={showDiagnosis} onChange={e => setShowDiagnosis(e.target.checked)}/> Show diagnosis</label>}
      <p>For a referring doctor, ask the patient first and switch off the charges.</p>
    </div>}
    {!patient ? <div className="desk-empty">Choose a patient to see the report.</div> : <article className="session-report">
      <header><div><h2>{clinicName}</h2>{settings?.address && <p>{settings.address}</p>}<p>{[settings?.phone && `Phone ${settings.phone}`, settings?.registration_number && `Reg. no. ${settings.registration_number}`].filter(Boolean).join(' · ')}</p></div>
        <div><strong>Session report</strong><p>{from === to ? fmtDate(localDay(from)) : `${fmtDate(localDay(from))} to ${fmtDate(localDay(to))}`}</p></div></header>
      <dl className="report-facts">
        <div><dt>Patient</dt><dd>{patient.full_name}</dd></div><div><dt>Patient ID</dt><dd>{patientNo(patient)}</dd></div>
        {patient.referring_doctor && <div><dt>Referred by</dt><dd>{patient.referring_doctor}</dd></div>}
        {showDiagnosis && diagnosis && <div><dt>Diagnosis</dt><dd>{diagnosis}</dd></div>}
      </dl>
      <dl className="report-counts">
        {progress.planned != null && <div><dt>Total sessions planned</dt><dd>{progress.planned}</dd></div>}<div><dt>Completed{to < today ? ` by ${fmtDate(localDay(to))}` : ''}</dt><dd>{progress.done}</dd></div>
        {progress.left != null && <div><dt>Remaining</dt><dd>{progress.left}</dd></div>}
        {showMoney && <div><dt>{balance < 0 ? 'Advance today' : 'Balance due today'}</dt><dd>{money(Math.abs(balance))}</dd></div>}
      </dl>
      <h3>Sessions</h3>
      {rows.length ? <div className="report-scroll"><table><thead><tr><th>Session</th><th>Date</th><th>Therapist</th><th>Treatment</th>{showMoney && <><th className="num">Charge</th><th>Payment</th></>}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}><td>{numberText(numbers.get(row.id))}</td><td>{fmtDate(row.session_date)}<small>{fmtClock(row.session_date)}</small></td>
          <td>{staffById.get(row.therapist_id)?.full_name || '—'}</td><td>{appts.find(a => a.id === row.appointment_id)?.service_type || '—'}</td>
          {showMoney && <><td className="num">{isCharged(row.billing_status) && row.session_charge == null ? '—' : chargeText(row)}</td><td>{settled.get(row.id) || '—'}</td></>}</tr>)}</tbody>
        {showMoney && <tfoot><tr><th colSpan="4">Charges for {rows.length} {rows.length === 1 ? 'session' : 'sessions'}</th><td className="num">{money(charged)}</td><td/></tr></tfoot>}</table></div>
        : <p className="report-none">No completed session in these dates.</p>}
      {showMoney && <><h3>Payments received</h3>
        {receipts.length ? <div className="report-scroll"><table><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th className="num">Amount</th></tr></thead>
          <tbody>{receipts.map(row => <tr key={row.id}><td>{fmtDate(row.payment_date)}</td><td>{methodLabels[row.payment_method] || row.payment_method}</td><td>{row.transaction_reference || '—'}</td><td className="num">{money(row.amount)}</td></tr>)}</tbody>
          <tfoot><tr><th colSpan="3">Total received</th><td className="num">{money(sum(receipts, 'amount'))}</td></tr></tfoot></table></div>
          : <p className="report-none">No payment in these dates.</p>}</>}
      <footer><span>Printed on {fmtDate(new Date())}</span><span className="report-sign">Signature</span></footer>
    </article>}
  </>
}
