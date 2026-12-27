import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Download } from 'lucide-react'
import { supabase } from './lib/supabase'
import { areasWith, diagnosesIn, diagnosisLabel, downloadCsv, fmtDate, periodDays, periods, plural } from './lib/analytics'
import { BarTable, MonthChart } from './AnalyticsCharts'
import AnalyticsPatients from './AnalyticsPatients'
import AnalyticsResearch from './AnalyticsResearch'
import AnalyticsTeam from './AnalyticsTeam'
import './analytics.css'

const views = { overview: 'Diagnoses', patients: 'Patient list', team: 'Team workload', research: 'Research' }

// Owner only. The database refuses everybody else, and does all the counting.
export default function Analytics({ reloadKey }) {
  const [view, setView] = useState('overview')
  const [period, setPeriod] = useState('m6')
  const [[from, to], setDays] = useState(() => periodDays('m6'))
  const [diagnosis, setDiagnosis] = useState('')
  const [therapist, setTherapist] = useState('')
  const [referral, setReferral] = useState('')
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const validDays = Boolean(from && to && from <= to)

  // The same filters go to every function, so all pages speak about the same patients.
  const call = useCallback((name, extra = {}) => supabase.rpc(name, {
    p_from: from, p_to: to, p_diagnoses: diagnosesIn(diagnosis), p_therapist: therapist || null, p_referral: referral || null, ...extra
  }), [from, to, diagnosis, therapist, referral])

  useEffect(() => {
    if (!validDays) return
    let current = true // an earlier, slower answer must not replace a newer one
    setBusy(true)
    call('analytics_overview').then(({ data: result, error }) => {
      if (!current) return
      setBusy(false)
      if (error) setNotice(`Could not load: ${error.message}`); else { setNotice(''); setData(result) }
    })
    return () => { current = false }
  }, [call, validDays, reloadKey])

  const choosePeriod = kind => { setPeriod(kind); if (kind !== 'custom') setDays(periodDays(kind)) }
  const choices = data?.choices || { diagnoses: [], therapists: [], referrals: [] }
  const areas = areasWith(choices.diagnoses)
  const filtered = diagnosis || therapist || referral
  const about = [diagnosis && diagnosisLabel(diagnosis), therapist && choices.therapists.find(x => x.id === therapist)?.name, referral].filter(Boolean).join(', ')

  async function downloadCounts() {
    setBusy(true); setNotice('')
    const { data: result, error } = await call('analytics_export', { p_kind: 'counts' })
    setBusy(false)
    if (error) { setNotice(`Could not download: ${error.message}`); return }
    const under = `under ${result.smallest_group}`
    downloadCsv(`patient-counts-${from}-to-${to}.csv`, [
      ['Patients with at least one completed session', `${fmtDate(from)} to ${fmtDate(to)}`], ['Filter', about || 'All patients'], ['All patients', result.patients ?? 'not shown'], [],
      ['Group', 'Name', 'Patients'], ...result.rows.map(row => [row.section, row.name, row.patients ?? under])])
    setNotice(`✓ Counts downloaded. They hold no names, and groups under ${result.smallest_group} patients are joined.`)
  }

  const good = notice.startsWith('✓')
  return <div className="analytics">
    <div className="activity-views" role="group" aria-label="Analytics page">{Object.entries(views).map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => { setView(key); setNotice('') }}>{label}</button>)}</div>
    <div className="analytics-filters">
      <label>Period<select value={period} onChange={e => choosePeriod(e.target.value)}>{Object.entries(periods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {period === 'custom' && <><label>From<input type="date" value={from} max={to || undefined} onChange={e => setDays([e.target.value, to])}/></label><label>To<input type="date" value={to} min={from || undefined} onChange={e => setDays([from, e.target.value])}/></label></>}
      {view !== 'team' && <>
        <label>Diagnosis<select value={diagnosis} onChange={e => setDiagnosis(e.target.value)}><option value="">All diagnoses</option>
          {areas.length > 0 && <optgroup label="Whole area">{areas.map(area => <option key={area.value} value={area.value}>{area.label}</option>)}</optgroup>}
          <optgroup label="One diagnosis">{choices.diagnoses.map(name => <option key={name}>{name}</option>)}</optgroup></select></label>
        <label>Therapist<select value={therapist} onChange={e => setTherapist(e.target.value)}><option value="">All therapists</option>{choices.therapists.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label>Referral source<select value={referral} onChange={e => setReferral(e.target.value)}><option value="">All sources</option>{choices.referrals.map(name => <option key={name}>{name}</option>)}</select></label>
        {filtered && <button type="button" className="admin-mini" onClick={() => { setDiagnosis(''); setTherapist(''); setReferral('') }}>Clear filters</button>}
      </>}
    </div>
    {notice && <div className={good ? 'admin-notice ok' : 'admin-notice'} role="status">{good ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}{notice.replace(/^✓ /, '')}</div>}
    {!validDays ? <div className="desk-empty">Choose a first day and a last day.</div>
      : view === 'patients' ? <AnalyticsPatients call={call} reloadKey={reloadKey}/>
      : view === 'team' ? <AnalyticsTeam from={from} to={to} reloadKey={reloadKey}/>
      : view === 'research' ? <AnalyticsResearch call={call} from={from} to={to} reloadKey={reloadKey}/>
      : data ? <Overview data={data} busy={busy} about={about} from={from} to={to} filtered={Boolean(diagnosis)} onDiagnosis={setDiagnosis} onDownload={downloadCounts}/>
      : !notice && <div className="desk-empty">Loading…</div>}
  </div>
}

const patientsAndSessions = [['patients', 'Patients'], ['sessions', 'Sessions']]
const withNew = [['patients', 'Patients'], ['new_patients', 'New'], ['sessions', 'Sessions']]

const counts = { diagnoses: 'Diagnoses', treatments: 'Treatments', referrals: 'Referral sources', therapists: 'Therapists' }

function Overview({ data, busy, about, from, to, filtered, onDiagnosis, onDownload }) {
  const [count, setCount] = useState('diagnoses')
  return <div className={busy ? 'is-loading' : ''} aria-busy={busy}>
    <div className="analytics-answer">
      <p><strong>{plural(data.patients, 'patient')}</strong> completed at least one session from {fmtDate(from)} to {fmtDate(to)}.{about && <> Filter: <b>{about}</b>.</>}</p>
      {data.patients > 0 && <button type="button" className="admin-mini" onClick={onDownload} disabled={busy}><Download size={16}/> Download counts</button>}
    </div>
    {!data.patients ? <div className="desk-empty">No completed sessions match. Try longer dates or fewer filters.</div> : <>
      <div className="kpi-grid">{[['New patients', data.new_patients], ['Returning patients', data.patients - data.new_patients], ['Sessions completed', data.sessions], ['Patients without a diagnosis', data.without_diagnosis]].map(([label, value]) => <article key={label} className="kpi"><small>{label}</small><strong>{value}</strong></article>)}</div>
      <div className="activity-views" role="group" aria-label="Count by">{Object.entries(counts).map(([key, label]) => <button key={key} type="button" aria-pressed={count === key} onClick={() => setCount(key)}>{label}</button>)}</div>
      <div className="analytics-grid">
        <div>
          {count === 'diagnoses' && <BarTable title="Diagnoses" first="Diagnosis" rows={data.diagnoses} columns={withNew} empty="No diagnosis is recorded for these patients." onPick={filtered ? null : onDiagnosis}
            note="A patient whose diagnosis changed counts once under each diagnosis."/>}
          {count === 'treatments' && <BarTable title="Treatments given" first="Treatment" rows={data.treatments} columns={patientsAndSessions} note="One session can hold several treatments."/>}
          {count === 'referrals' && <BarTable title="Referral sources" first="Source" rows={data.referrals} columns={withNew}/>}
          {count === 'therapists' && <BarTable title="Therapists" first="Therapist" rows={data.therapists} columns={patientsAndSessions} note="A patient treated by two therapists counts under both."/>}
        </div>
        <div><MonthChart months={data.months}/></div>
      </div>
      <p className="analytics-note">New means that the first session at the clinic was in this period.</p>
    </>}
  </div>
}
