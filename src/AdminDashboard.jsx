import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ChevronLeft, CalendarDays, ClipboardList, LogOut, RefreshCw, Users, X, Menu, BarChart3, CheckCircle2, Clock3, AlertCircle, Plus, LayoutDashboard, Wallet, FileText, Pencil, Printer, Download, UserCog, Repeat2, Clock } from 'lucide-react'
import { supabase } from './lib/supabase'
import moveupLogo from './moveup-logo.png'
import TodayVisits from './TodayVisits'
import DayBoard, { ViewSwitch, WeekBoard, sameDay, shownVisit, startOfDay, weekStart } from './DayBoard'
import RowMenu from './RowMenu'
import { Sheet } from './DeskShell'
import SessionDial from './SessionDial'
import TreatmentPicker from './TreatmentPicker'
import BookingForm from './BookingForm'
import BookingList from './BookingList'
import WeekdayPicker, { WeekdaySummary } from './WeekdayPicker'
import { callText, isDue, leadIds, openBookings, problemText, whatsappAgreed } from './lib/bookings'
import TreatmentSheet from './TreatmentSheet'
import { AssessmentCard, AssessmentSheet, mustAssess } from './Assessment'
import ReasonDialog, { ruleMessage } from './ReasonDialog'
import { useTableCards } from './lib/useTableCards'
import PersonSearch from './PersonSearch'
import PatientSearchSelect from './PatientSearchSelect'
import StopTreatment, { StoppedNote, stoppedText } from './StopTreatment'
import TeamSettings from './TeamSettings'
import TeamActivity from './TeamActivity'
import NotificationBell from './NotificationBell'
import Analytics from './Analytics'
import { useLook } from './lib/look'
import LookSwitch from './LookSwitch'
import SidePanel from './SidePanel'
import { matchesSearch } from './lib/search'
import { phoneProblem, typePhone } from './lib/phone'
import { agreementText, langLabels, savedWaLang, saveWaLang, waLink, waTemplates, waText } from './lib/whatsapp'
import { canTreat, visitTypeLabels, CLINIC_ADDRESS } from './lib/roles'
import { joinTreatments, splitTreatments, suitsDiagnosis } from './lib/treatments'
import SessionReport from './SessionReport'
import { BillingSettings, ChargeForm, PlanForm, firstPlanDay } from './BillingForms'
import { durationOptions, fmtDate } from './lib/dates'
import { fetchAll } from './lib/fetchAll'
import { accountStatus, billingLabels, chargeText, clinicFee, feeFor, isCharged, methodLabels, money, numberSessions, numberText, patientNo, payClass, progressOn, referralChoices, referralName, referralText, settleSessions } from './lib/billing'
import './admin-patients.css'
import './billing.css'

const billingChoices = ['billed', 'waived']
const periodOptions = { month: 'This month', last: 'Last month', year: 'This year', all: 'All time' }

const todayStr = () => toDateInput(new Date())
const currentMonthValue = () => todayStr().slice(0, 7)
const monthEndInput = value => {
  const [year, month] = String(value || currentMonthValue()).split('-').map(Number)
  return toDateInput(new Date(year, month, 0))
}
const monthLabel = value => value ? new Date(`${value}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : ''

function buildScheduledOccurrences(schedule, month, existingAppointments = [], leaveRows = []) {
  if (!month || !Array.isArray(schedule.weekdays) || !schedule.weekdays.length) return []
  const [year, monthNumber] = month.split('-').map(Number)
  const lastDay = new Date(year, monthNumber, 0).getDate()
  const today = todayStr()
  const startsOn = String(schedule.starts_on || today).slice(0,10)
  const [hours, minutes] = String(schedule.visit_time || '').slice(0,5).split(':').map(Number)
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) throw new Error('Choose an appointment time before generating visits.')
  const allowedDays = new Set(schedule.weekdays.map(Number))
  const occupiedDates = new Set(existingAppointments
    .map(item => toDateInput(new Date(item.scheduled_start))))
  const leaveDates = new Set(leaveRows.map(item=>String(item.leave_date).slice(0,10)))
  const rows = []
  for (let day=1; day<=lastDay; day++) {
    const date = new Date(year,monthNumber-1,day)
    const dateKey = toDateInput(date)
    if (!allowedDays.has(date.getDay()) || dateKey < startsOn || dateKey < today) continue
    if (occupiedDates.has(dateKey) || leaveDates.has(dateKey)) continue
    const start = new Date(year,monthNumber-1,day,hours,minutes,0,0)
    if (start.getTime() < Date.now()) continue
    const end = new Date(start.getTime()+Number(schedule.duration_minutes||60)*60000)
    rows.push({
      visit_schedule_id:schedule.id, patient_id:schedule.patient_id,
      therapist_id:schedule.therapist_id||null,
      scheduled_start:start.toISOString(), scheduled_end:end.toISOString(),
      visit_type:schedule.visit_type, visit_address:schedule.visit_address, service_type:schedule.service_type, status:'confirmed'
    })
  }
  return rows
}

const periodRange = p => { const n = new Date(), y = n.getFullYear(), m = n.getMonth(); if (p === 'month') return [new Date(y, m, 1), new Date(y, m + 1, 1)]; if (p === 'last') return [new Date(y, m - 1, 1), new Date(y, m, 1)]; if (p === 'year') return [new Date(y, 0, 1), new Date(y + 1, 0, 1)]; return [new Date(0), new Date(8.64e15)] }
const statusLabels = { requested: 'Requested', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show', rescheduled: 'Rescheduled' }
const pad = n => String(n).padStart(2, '0')
const toDateInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const showLatest = scroller => { if (scroller) scroller.scrollLeft = scroller.scrollWidth } // the newest month is on the right
const toTimeInput = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const fmtDay = v => new Date(v).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const fmtClock = v => new Date(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
const isOpenStatus = st => st === 'requested' || st === 'confirmed'
const STAGE_DAYS = 21
const stageLabels = { new: 'Awaiting first visit', scheduled: 'First visit scheduled', active: 'In treatment', inactive: 'No visit in 3 weeks', stopped: 'Stopped treatment' }
const stageOrder = ['new', 'scheduled', 'active', 'inactive', 'stopped']

const dateLabel = value => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'

export default function AdminDashboard({ session, access, onSignOut, onSwitchRole }) {
  useTableCards()
  const greetingName = access.name
  const [dataBusy, setDataBusy] = useState(false)
  const [requests, setRequests] = useState([])
  const [patients, setPatients] = useState([])
  const [visitSchedules, setVisitSchedules] = useState([])
  const [plans, setPlans] = useState([])
  const [scheduleMonth, setScheduleMonth] = useState(currentMonthValue())
  const [monthlyForm, setMonthlyForm] = useState(null)
  const [monthlyBusy, setMonthlyBusy] = useState(false)
  const [monthlyError, setMonthlyError] = useState('')
  const [activeTab, setActiveTab] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [activityView, setActivityView] = useState('clinic')
  const [activityDate, setActivityDate] = useState(() => new Date())
  const [activityReload, setActivityReload] = useState(0)
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')
  const [pForm, setPForm] = useState(null)
  const [pBusy, setPBusy] = useState(false)
  const [pError, setPError] = useState('')
  const [booking, setBooking] = useState(null) // the open booking form: { row, start, slot }
  const [dismissing, setDismissing] = useState(null)
  const [dupAck, setDupAck] = useState(false)
  const [appts, setAppts] = useState([])
  const [sessions, setSessions] = useState([])
  const [leaveDays, setLeaveDays] = useState([])
  const [calendarMonth, setCalendarMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [leaveBusy, setLeaveBusy] = useState(false)
  const [staff, setStaff] = useState([])
  const [apptFilter, setApptFilter] = useState('open')
  const [apptView, setApptView] = useState('day')
  const [apptDay, setApptDay] = useState(() => startOfDay(new Date()))
  const [pickedVisit, setPickedVisit] = useState(null)
  const [aForm, setAForm] = useState(null)
  const [aBusy, setABusy] = useState(false)
  const [aError, setAError] = useState('')
  const [aAck, setAAck] = useState(false)
  const [overlapReason, setOverlapReason] = useState('')
  const [reasonFor, setReasonFor] = useState(null)
  const [cForm, setCForm] = useState(null)
  const [cBusy, setCBusy] = useState(false)
  const [cError, setCError] = useState('')
  const [payments, setPayments] = useState([])
  const [msg, setMsg] = useState(null)
  const [profileId, setProfileId] = useState(null)
  const [profilePart, setProfilePart] = useState('overview') // blue design: the open tab of the patient page
  const look = useLook()
  const [stageFilter, setStageFilter] = useState('all')
  const [payView, setPayView] = useState('balances')
  const [dailyDate, setDailyDate] = useState(todayStr())
  const [payForm, setPayForm] = useState(null)
  const [treating, setTreating] = useState(false)
  const [payBusy, setPayBusy] = useState(false)
  const [payError, setPayError] = useState('')
  const [dashPeriod, setDashPeriod] = useState('month')
  const [rFrom, setRFrom] = useState(todayStr())
  const [rTo, setRTo] = useState(todayStr())
  const [rPatient, setRPatient] = useState('')
  const [rDoctor, setRDoctor] = useState('')
  const [clinic, setClinic] = useState(null)
  const [sessionPlans, setSessionPlans] = useState([])
  const [billingForm, setBillingForm] = useState(null) // { kind: 'settings' | 'plan' | 'charge', patient, plan, session }
  const [report, setReport] = useState(null) // { patientId, from, to }, or null for the visit list

  useEffect(() => {
    if (!sidebarOpen) return
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = event => { if (event.key === 'Escape') setSidebarOpen(false) }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [sidebarOpen])

  const [assessed, setAssessed] = useState({}) // the state of each patient's assessment
  const [assessing, setAssessing] = useState(null) // { id, name } when a visit cannot be completed before the assessment
  const [stops, setStops] = useState({}) // the patients who stopped treatment, by id
  const [stopping, setStopping] = useState(null) // { patient, stop } while the stop or restart window is open
  const loadedAt = useRef(0)
  // quiet: a reload that nobody asked for. It keeps the message on the screen, and changes nothing if a part does not load.
  const loadData = useCallback(async (quiet = false) => {
    loadedAt.current = Date.now()
    setDataBusy(true); if (!quiet) setNotice('')
    try {
      const [bk, pt, ap, se, st, pm, ld, vs, tp, cs, sp, as, sx] = await Promise.all([
        fetchAll(() => supabase.from('booking_requests').select('*').order('created_at', { ascending: false }).order('id')),
        fetchAll(() => supabase.from('patients').select('*').order('created_at', { ascending: false }).order('id')),
        fetchAll(() => supabase.from('appointments').select('*').order('scheduled_start', { ascending: true }).order('id')),
        fetchAll(() => supabase.from('session_records').select('id, appointment_id, patient_id, therapist_id, session_date, session_charge, billing_status').order('id')),
        supabase.from('profiles').select('id, full_name, greeting_name, role, is_active, staff_role_assignments(role)').neq('role', 'patient'),
        fetchAll(() => supabase.from('payments').select('*').order('payment_date', { ascending: false }).order('id')),
        supabase.from('patient_leave_days').select('id, patient_id, leave_date, note, created_by, created_at').order('leave_date', { ascending: true }).limit(5000),
        supabase.from('patient_visit_schedules').select('*').eq('is_active', true).order('created_at', { ascending: true }).limit(1000),
        supabase.from('treatment_plans').select('id, patient_id, diagnosis, interventions, created_at').eq('status', 'active').order('created_at', { ascending: false }).limit(2000),
        supabase.from('clinic_settings').select('clinic_name, address, phone, registration_number, default_session_fee').maybeSingle(),
        fetchAll(() => supabase.from('session_plans').select('id, patient_id, total_sessions, starts_on').order('id')),
        supabase.rpc('assessment_states', { p_role: 'owner' }),
        supabase.rpc('stopped_patients', { p_role: 'owner' })
      ])
      if (quiet && [bk, pt, ap, se, st, pm, ld, vs, tp, cs, sp, as, sx].some(x => x.error)) return
      if (bk.error) throw bk.error
      setRequests(bk.data || [])
      const problems = []
      if (pt.error) { setPatients([]); problems.push(`patients (${pt.error.message})`) } else setPatients(pt.data || [])
      if (ap.error) { setAppts([]); problems.push(`appointments (${ap.error.message})`) } else setAppts(ap.data || [])
      if (se.error) { setSessions([]); problems.push(`sessions (${se.error.message})`) } else setSessions(se.data || [])
      if (st.error) { setStaff([]); problems.push(`team (${st.error.message})`) } else setStaff(st.data || [])
      if (pm.error) { setPayments([]); problems.push(`payments (${pm.error.message})`) } else setPayments(pm.data || [])
      if (ld.error) { setLeaveDays([]); problems.push(`patient leave days (${ld.error.message})`) } else setLeaveDays(ld.data || [])
      if (vs.error) { setVisitSchedules([]); problems.push(`monthly schedules (${vs.error.message})`) } else setVisitSchedules(vs.data || [])
      if (tp.error) { setPlans([]); problems.push(`diagnoses (${tp.error.message})`) } else setPlans(tp.data || [])
      if (cs.error) problems.push(`clinic fee (${cs.error.message})`); else setClinic(cs.data)
      if (sp.error) { setSessionPlans([]); problems.push(`planned sessions (${sp.error.message})`) } else setSessionPlans(sp.data || [])
      if (as.error) problems.push(`assessments (${as.error.message})`); else setAssessed(as.data || {})
      if (sx.error) problems.push(`stopped treatments (${sx.error.message})`); else setStops(sx.data || {})
      if (problems.length) setNotice(`Some data could not load: ${problems.join('; ')}`)
    } catch (error) {
      if (!quiet) setNotice(error.message || 'Could not load dashboard data.')
    } finally { setDataBusy(false) }
  }, [])

  useEffect(() => { loadData() }, [loadData])
  // Reception and therapists change visits too, so coming back to this page after a minute shows their changes.
  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > 60000) loadData(true) }
    document.addEventListener('visibilitychange', check); window.addEventListener('focus', check)
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check) }
  }, [loadData])

  // While a patient page is open, look every 5 seconds for visits that reception or a therapist cancelled or completed.
  const latest = useRef({})
  latest.current = { appts, sessions }
  useEffect(() => {
    if (!profileId) return
    let stopped = false, waiting = false
    const check = async () => {
      if (waiting || document.visibilityState !== 'visible') return
      waiting = true
      const before = latest.current
      try {
        const [ap, se] = await Promise.all([
          fetchAll(() => supabase.from('appointments').select('*').eq('patient_id', profileId).order('scheduled_start', { ascending: true }).order('id')),
          fetchAll(() => supabase.from('session_records').select('id, appointment_id, patient_id, therapist_id, session_date, session_charge, billing_status').eq('patient_id', profileId).order('id'))
        ])
        if (stopped || ap.error || se.error) return
        // Rows changed on this screen while the answer was on its way are newer, so they stay until the next look.
        const merge = (old, rows) => current => {
          if (current !== old) return current
          const byId = list => JSON.stringify([...list].sort((a, b) => a.id < b.id ? -1 : 1))
          return byId(current.filter(x => x.patient_id === profileId)) === byId(rows) ? current : [...current.filter(x => x.patient_id !== profileId), ...rows]
        }
        setAppts(merge(before.appts, ap.data)); setSessions(merge(before.sessions, se.data))
      } catch { /* No connection for a moment. The next look tries again. */ } finally { waiting = false }
    }
    check()
    const timer = setInterval(check, 5000)
    return () => { stopped = true; clearInterval(timer) }
  }, [profileId])

  // A new person always starts here. slot keeps the time that was pressed on the day board.
  function openBooking(row = null, start = '', slot) { setAForm(null); goTab('requests'); setBooking({ row, start, slot }) }
  async function dismissBooking() {
    const row = dismissing
    setDismissing(null); setNotice('')
    const { error } = await supabase.from('booking_requests').update({ status: 'cancelled' }).eq('id', row.id)
    if (error) { setNotice(`Could not dismiss the booking: ${error.message}`); return }
    setRequests(current => current.map(item => item.id === row.id ? { ...item, status: 'cancelled' } : item))
    setNotice(`✓ ${row.patient_name} dismissed.`)
  }
  async function bookingSaved({ text, patient_id, appointment_id, start, form }) {
    let repeatText = ''
    if (form?.repeat) {
      try {
        const { created } = await saveMonthlySchedule({ patient_id, weekdays: form.weekdays, visit_time: form.time, duration_minutes: Number(form.duration), therapist_id: form.therapist_id,
          service_type: form.treatment, visit_type: form.visit_type, visit_address: form.visit_address, starts_on: form.date }, form.date.slice(0, 7))
        repeatText = ` ${created} more ${created === 1 ? 'visit' : 'visits'} added until the end of the month.`
      } catch (error) { repeatText = ` The weekly visits were not completed: ${error.message} Please check them with “Set monthly schedule”.` }
    }
    setBooking(null)
    if (appointment_id) { goTab('appointments'); setApptView('day'); setApptDay(startOfDay(start)) }
    await loadData()
    setNotice(text + repeatText)
    if (!appointment_id) return
    showVisit(appointment_id)
    if (form.whatsapp_consent) openMsg({ id: patient_id, full_name: form.patient_name.trim(), phone: form.phone }, 'firstVisit', { therapist_id: form.therapist_id, scheduled_start: start.toISOString(), scheduled_end: new Date(+start + Number(form.duration) * 60000).toISOString(), visit_type: form.visit_type, visit_address: form.visit_address, service_type: form.treatment, status: 'confirmed' })
  }

  function openEdit(pt) {
    setPForm({ id: pt.id, full_name: pt.full_name || '', phone: pt.phone || '', address: pt.address || '', date_of_birth: pt.date_of_birth || '', referral_source: referralName(pt.referral_source), referral_source_other: pt.referral_source_other || '', referring_doctor: pt.referring_doctor || '', default_session_fee: pt.default_session_fee ?? '', assigned_therapist: pt.assigned_therapist || '', whatsapp_consent: whatsappAgreed(pt, cardByPatient.get(pt.id)) })
    setPError(''); setDupAck(false)
  }
  function openMsg(pt, kind = 'thanks', appointment = null) {
    const therapistName = appointment?.therapist_id ? (staffById.get(appointment.therapist_id)?.full_name || '') : ''
    const lang = savedWaLang(pt.id)
    setMsg({ pt, kind, lang, appointment, therapistName, text: waText(kind, lang, pt.full_name, appointment, therapistName) })
  }
  async function openSessionMsg(appt) {
    const pt = patientById.get(appt.patient_id)
    if (!pt) return
    // Counted on the server, because a session completed a moment ago may not be in the loaded list yet.
    const { data: progress, error } = await supabase.rpc('owner_session_progress', { p_patient_id: pt.id, p_at: appt.scheduled_start })
    const count = progress?.number
    if (error || !count) { setNotice('Could not count the sessions for the WhatsApp message. Please use the WhatsApp button on the completed visit to try again.'); return }
    const therapist = staffById.get(appt.therapist_id || session.user.id)
    const therapistName = therapist?.greeting_name || therapist?.full_name || ''
    const lang = savedWaLang(pt.id)
    setMsg({ pt, kind: 'sessionDone', lang, appointment: appt, therapistName, sessionNumber: count, text: waText('sessionDone', lang, pt.full_name, appt, therapistName, count) })
  }
  function setMsgField(key, value) {
    if (key === 'lang') saveWaLang(msg.pt.id, value)
    setMsg(m => {
      const n = { ...m, [key]: value }
      if (key !== 'text') n.text = waText(n.kind, n.lang, m.pt.full_name, m.appointment, m.therapistName, m.sessionNumber)
      return n
    })
  }
  function closeForm() { if (!pBusy) setPForm(null) }
  function setF(key, value) { setPForm(p => ({ ...p, [key]: value })); setDupAck(false) }

  async function generateScheduleAppointments(schedule, month) {
    if (!schedule?.id) throw new Error('Save the patient’s monthly schedule first.')
    if (!month || month < currentMonthValue()) throw new Error('Choose the current month or a future month.')
    const monthStart = new Date(`${month}-01T00:00:00`)
    const nextMonthStart = new Date(monthStart.getFullYear(),monthStart.getMonth()+1,1)
    const {data:existing,error:existingError}=await supabase.from('appointments')
      .select('scheduled_start,status,treatment_stop_id').eq('patient_id',schedule.patient_id)
      .gte('scheduled_start',monthStart.toISOString()).lt('scheduled_start',nextMonthStart.toISOString())
    if(existingError) throw existingError
    const leaveRows=leaveDays.filter(row=>row.patient_id===schedule.patient_id&&String(row.leave_date).slice(0,7)===month)
    const rows=buildScheduledOccurrences(schedule,month,(existing||[]).filter(row=>!row.treatment_stop_id),leaveRows)
    if(!rows.length) return {created:0,matched:0}
    const {data,error}=await supabase.from('appointments')
      .upsert(rows,{onConflict:'visit_schedule_id,scheduled_start',ignoreDuplicates:true}).select('id')
    if(error) throw new Error(ruleMessage(error))
    return {created:data?.length||0,matched:rows.length}
  }

  async function syncFutureScheduledAppointmentTimes(schedule) {
    const {data:linked,error}=await supabase.from('appointments')
      .select('id,scheduled_start,status')
      .eq('visit_schedule_id',schedule.id)
      .in('status',['requested','confirmed'])
      .gt('scheduled_start',new Date().toISOString())
    if(error) throw error

    const [hours,minutes]=String(schedule.visit_time||'').slice(0,5).split(':').map(Number)
    if(!Number.isInteger(hours)||!Number.isInteger(minutes)) throw new Error('Choose an appointment time before saving the schedule.')
    const now=Date.now()
    let updated=0,skippedPastToday=0

    for(const appointment of linked||[]) {
      const oldStart=new Date(appointment.scheduled_start)
      const start=new Date(oldStart.getFullYear(),oldStart.getMonth(),oldStart.getDate(),hours,minutes,0,0)
      if(start.getTime()<=now) {
        skippedPastToday++
        continue
      }
      const end=new Date(start.getTime()+Number(schedule.duration_minutes||60)*60000)
      const {error:updateError}=await supabase.from('appointments')
        .update({scheduled_start:start.toISOString(),scheduled_end:end.toISOString()})
        .eq('id',appointment.id)
        .eq('visit_schedule_id',schedule.id)
      if(updateError) throw new Error(ruleMessage(updateError))
      updated++
    }
    return {updated,skippedPastToday}
  }

  // The latest active treatment plan holds the patient's diagnosis. Database rules show it only to the owner and the patient's therapist.
  const planFor = patientId => plans.find(plan => plan.patient_id === patientId)
  const treatmentStart = patientId => {
    const diagnosis = planFor(patientId)?.diagnosis || ''
    const last = appts.filter(a => a.patient_id === patientId && a.status !== 'cancelled').at(-1)
    const usual = splitTreatments(planFor(patientId)?.interventions || visitScheduleByPatient.get(patientId)?.service_type || last?.service_type)
    return { diagnosis, fixDiagnosis: false, service_type: joinTreatments(usual.filter(name => suitsDiagnosis(name, diagnosis))) }
  }
  // Runs after the visit or patient is saved, so a problem here never loses that work. Returns a sentence for the notice, or ''.
  async function saveDiagnosis(patientId, diagnosis, replace) {
    const name = (diagnosis || '').trim(), current = planFor(patientId)
    if (!name || name === current?.diagnosis) return ''
    const { data, error } = current && replace
      ? await supabase.from('treatment_plans').update({ diagnosis: name }).eq('id', current.id).select('id')
      : await supabase.from('treatment_plans').insert({ patient_id: patientId, therapist_id: session.user.id, diagnosis: name, start_date: todayStr() }).select('id')
    if (!error && data?.length) return ''
    return !error || error.code === '42501' ? ' The diagnosis was not saved, because only an admin login or the patient’s own therapist can change it.' : ` The diagnosis was not saved: ${error.message}`
  }

  async function saveMonthlySchedule(values, month) {
    const weekdays=[...new Set((values.weekdays||[]).map(Number))].sort((a,b)=>a-b)
    if(!values.patient_id) throw new Error('Choose a patient.')
    if(!weekdays.length) throw new Error('Choose at least one weekday.')
    if(!values.starts_on) throw new Error('Choose a schedule start date.')
    if(!values.visit_time||!values.service_type||!values.therapist_id) throw new Error('Complete the time, therapist and treatment.')
    if(!values.visit_address?.trim()) throw new Error('Enter the visit address.')
    const payload={
      patient_id:values.patient_id, weekdays, visit_time:values.visit_time,
      duration_minutes:Number(values.duration_minutes||60), therapist_id:values.therapist_id,
      service_type:values.service_type, visit_type:values.visit_type, visit_address:values.visit_address.trim(),
      starts_on:values.starts_on, is_active:true, created_by:session.user.id
    }
    const {data:schedule,error}=await supabase.from('patient_visit_schedules')
      .upsert(payload,{onConflict:'patient_id'}).select('*').single()
    if(error) throw error
    const timeSync = await syncFutureScheduledAppointmentTimes(schedule)
    const generated = await generateScheduleAppointments(schedule,month)
    return { ...generated, updated: timeSync.updated, skippedPastToday: timeSync.skippedPastToday }
  }

  async function generateForAllScheduledPatients() {
    if(monthlyBusy) return
    if(!visitSchedules.length) {
      setNotice('Set up a monthly schedule for each existing patient once. Then this action can generate appointments for everyone.')
      return
    }
    setMonthlyBusy(true); setNotice('')
    let created=0, completed=0
    const failed=[]
    try {
      for(const schedule of visitSchedules) {
        try {
          const result=await generateScheduleAppointments(schedule,scheduleMonth)
          created+=result.created; completed++
        } catch(error) {
          failed.push(`${patientById.get(schedule.patient_id)?.full_name||'A patient'}: ${error.message}`)
        }
      }
      await loadData()
      setNotice(failed.length
        ? `Generated ${created} appointment(s) for ${completed} schedule(s). Some schedules need attention: ${failed.join('; ')}`
        : `✓ Generated ${created} new appointment(s) for ${completed} patient schedule(s) in ${monthLabel(scheduleMonth)}. Existing visits and leave days were skipped.`)
    } finally { setMonthlyBusy(false) }
  }

  function openMonthlySchedule(patientId='') {
    const patient=patients.find(item=>item.id===patientId)
    const saved=visitScheduleByPatient.get(patientId)
    const createdDate=patient?.created_at?String(patient.created_at).slice(0,10):todayStr()
    setMonthlyError('')
    setMonthlyForm({
      patient_id:patientId, weekdays:saved?.weekdays?.map(Number)||[],
      visit_time:saved?.visit_time?String(saved.visit_time).slice(0,5):'',
      duration_minutes:String(saved?.duration_minutes||60),
      therapist_id:saved?.therapist_id||session.user.id,
      visit_type:saved?.visit_type||'home',
      ...treatmentStart(patientId),
      visit_address:saved?.visit_address||patient?.address||'',
      starts_on:saved?.starts_on||(createdDate>todayStr()?createdDate:todayStr()),
      month:scheduleMonth
    })
  }

  async function submitMonthlySchedule(e) {
    e.preventDefault(); setMonthlyError('')
    const form=monthlyForm
    if(!form.patient_id) {setMonthlyError('Choose a patient.');return}
    if(form.month<currentMonthValue()) {setMonthlyError('Choose the current month or a future month.');return}
    setMonthlyBusy(true)
    try {
      const result=await saveMonthlySchedule({
        patient_id:form.patient_id,weekdays:form.weekdays,visit_time:form.visit_time,
        duration_minutes:Number(form.duration_minutes),therapist_id:form.therapist_id,
        service_type:form.service_type,visit_type:form.visit_type,visit_address:form.visit_address,starts_on:form.starts_on
      },form.month)
      const diagnosisProblem=await saveDiagnosis(form.patient_id,form.diagnosis,form.fixDiagnosis)
      setScheduleMonth(form.month); setMonthlyForm(null)
      await loadData()
      setNotice(`✓ Monthly schedule saved. ${result.updated} future appointment time(s) updated and ${result.created} new appointment(s) created for ${patients.find(item=>item.id===form.patient_id)?.full_name||'the patient'} in ${monthLabel(form.month)}. Existing visits and leave days were skipped.${result.skippedPastToday ? ` ${result.skippedPastToday} appointment(s) today were left unchanged because the new time had already passed.` : ''}${diagnosisProblem}`)
    } catch(error) {setMonthlyError(error.message||'Could not save the monthly schedule.')}
    finally {setMonthlyBusy(false)}
  }

  async function savePatient(e) {
    e.preventDefault(); setPError('')
    const f=pForm, name=f.full_name.trim(), phone=f.phone.trim()
    if(name.length<2){setPError('Enter the patient’s full name.');return}
    const badPhone=phoneProblem(f.phone,patients.find(p=>p.id===f.id)?.phone)
    if(badPhone){setPError(badPhone);return}
    if(!f.address.trim()){setPError('Enter the home visit address.');return}
    if(!f.referral_source){setPError('Choose how they found MoveUp.');return}
    if(f.referral_source==='Doctor referral'&&!f.referring_doctor.trim()){setPError('Enter the referring doctor’s name.');return}
    if(f.default_session_fee===''&&!clinicFee(clinic)){setPError('Enter the fee for one session.');return}
    const fee=f.default_session_fee===''?null:Number(f.default_session_fee)
    if(fee!==null&&(!Number.isFinite(fee)||fee<0)){setPError('Session fee must be a number, 0 or more.');return}
    if(f.referral_source==='Other'&&!f.referral_source_other.trim()){setPError('Describe the referral source for “Other”.');return}
    const digits=phone.replace(/\D/g,'')
    const dup=patients.find(p=>p.id!==f.id&&(p.phone||'').replace(/\D/g,'')===digits)
    if(dup&&!dupAck){setPError(`A patient with this phone already exists: ${dup.full_name}. Press Save patient again to add anyway (for example, family sharing a number).`);setDupAck(true);return}
    setPBusy(true)
    try{
      const row={
        full_name:name,phone,address:f.address.trim()||null,date_of_birth:f.date_of_birth||null,
        referral_source:f.referral_source||null,
        referral_source_other:f.referral_source==='Other'?f.referral_source_other.trim():null,
        referring_doctor:f.referring_doctor.trim()||null,default_session_fee:fee,assigned_therapist:f.assigned_therapist||null,whatsapp_consent:f.whatsapp_consent
      }
      const {error}=await supabase.from('patients').update({...row,updated_at:new Date().toISOString()}).eq('id',f.id)
      if(error) throw error
      setPForm(null)
      await loadData()
      setNotice(`✓ Patient “${name}” saved.`)
    }catch(error){setPError(error.message||'Could not save the patient.')}
    finally{setPBusy(false)}
  }

  const openRequests = useMemo(() => openBookings(requests, appts), [requests, appts])
  const dismissedRequests = useMemo(() => requests.filter(x => x.status === 'cancelled'), [requests])
  const dueCount = openRequests.filter(isDue).length
  // People who came through Bookings and have not completed a visit yet. They are not in the Patients list.
  const leads = useMemo(() => leadIds(requests, appts), [requests, appts])
  const cardByPatient = useMemo(() => new Map(requests.filter(x => x.patient_id).reverse().map(x => [x.patient_id, x])), [requests])
  const patientById = useMemo(() => new Map(patients.map(x => [x.id, x])), [patients])
  const staffById = useMemo(() => new Map(staff.map(x => [x.id, x])), [staff])
  const visitScheduleByPatient = useMemo(() => new Map(visitSchedules.map(x=>[x.patient_id,x])), [visitSchedules])
  const sessionByAppt = useMemo(() => new Map(sessions.map(x => [x.appointment_id, x])), [sessions])
  const sessionCount = useMemo(() => { const m = new Map(); sessions.forEach(x => m.set(x.patient_id, (m.get(x.patient_id) || 0) + 1)); return m }, [sessions])
  const groupByPatient = rows => { const m = new Map(); rows.forEach(x => { if (!m.has(x.patient_id)) m.set(x.patient_id, []); m.get(x.patient_id).push(x) }); return m }
  const sessionsByPatient = useMemo(() => groupByPatient(sessions), [sessions])
  const plansByPatient = useMemo(() => groupByPatient(sessionPlans), [sessionPlans])
  const progressFor = id => progressOn(sessionsByPatient.get(id) || [], plansByPatient.get(id) || [], todayStr())
  const chargeMissing = useMemo(() => sessions.filter(x => x.billing_status === 'unbilled' && x.session_charge == null), [sessions])
  const birthdaysToday = useMemo(() => patients.filter(x => x.date_of_birth && String(x.date_of_birth).slice(5) === todayStr().slice(5)), [patients])
  const openAppts = appts.filter(a => isOpenStatus(a.status)).length
  const activeMonthlySchedules = visitSchedules.length
  // The person already on a visit stays in the list, so that editing an old visit does not change it.
  const therapistOptions = (visitType, currentId) => {
    const options = staff.filter(x => x.id === currentId || canTreat(x, visitType))
    return options.length ? options : [{ id: session.user.id, full_name: 'Me' }]
  }
  const therapistFor = (visitType, id) => therapistOptions(visitType).some(x => x.id === id) ? id : session.user.id
  const addressFor = (visitType, patientId) => visitType === 'clinic' ? CLINIC_ADDRESS : (patientById.get(patientId)?.address || '')
  const assignable = staff.filter(x => canTreat(x, 'home') || canTreat(x, 'clinic'))
  const filteredAppts = useMemo(() => {
    const q = search.toLowerCase()
    const list = appts.filter(a => apptFilter === 'all' || (apptFilter === 'open' && isOpenStatus(a.status)) || (apptFilter === 'completed' && a.status === 'completed') || (apptFilter === 'closed' && (a.status === 'cancelled' || a.status === 'no_show')))
      .filter(a => matchesSearch(q, patientById.get(a.patient_id)?.full_name, patientById.get(a.patient_id)?.phone, patientById.get(a.patient_id)?.address, a.service_type, statusLabels[a.status], staffById.get(a.therapist_id)?.full_name, a.visit_address, dateLabel(a.scheduled_start)))
    return [...list].sort((x, y) => new Date(x.scheduled_start) - new Date(y.scheduled_start))
  }, [appts, apptFilter, search, patientById, staffById])

  const ledger = useMemo(() => {
    const m = new Map(); const g = id => { if (!m.has(id)) m.set(id, { charged: 0, paid: 0 }); return m.get(id) }
    sessions.forEach(x => { if (isCharged(x.billing_status)) g(x.patient_id).charged += Number(x.session_charge || 0) })
    payments.forEach(x => { if (x.status === 'completed') g(x.patient_id).paid += Number(x.amount) })
    return m
  }, [sessions, payments])
  const balanceRows = useMemo(() => patients.map(x => { const l = ledger.get(x.id) || { charged: 0, paid: 0 }; return { ...x, ...l, due: l.charged - l.paid } }).filter(x => x.charged || x.paid).filter(x => matchesSearch(search, x.full_name, x.phone)).sort((a, b) => b.due - a.due), [patients, ledger, search])
  const paymentRows = useMemo(() => payments.filter(x => matchesSearch(search, patientById.get(x.patient_id)?.full_name, patientById.get(x.patient_id)?.phone)), [payments, patientById, search])
  const dailyPaymentRows = useMemo(() => payments
    .filter(x => x.payment_date && toDateInput(new Date(x.payment_date)) === dailyDate)
    .sort((a, b) => new Date(a.payment_date) - new Date(b.payment_date)), [payments, dailyDate])
  const dailyCompletedRows = useMemo(() => dailyPaymentRows.filter(x => x.status === 'completed'), [dailyPaymentRows])
  const dailyCollected = useMemo(() => dailyCompletedRows.reduce((sum, x) => sum + Number(x.amount || 0), 0), [dailyCompletedRows])
  const dailyMethodTotals = useMemo(() => Object.entries(methodLabels).map(([method, label]) => ({
    method, label,
    amount: dailyCompletedRows.filter(x => x.payment_method === method).reduce((sum, x) => sum + Number(x.amount || 0), 0),
    count: dailyCompletedRows.filter(x => x.payment_method === method).length
  })), [dailyCompletedRows])
  const dailyRefundedRows = useMemo(() => dailyPaymentRows.filter(x => x.status === 'refunded'), [dailyPaymentRows])
  const dailyVoidedRows = useMemo(() => dailyPaymentRows.filter(x => x.status === 'void'), [dailyPaymentRows])
  const dailyRefundedAmount = useMemo(() => dailyRefundedRows.reduce((sum, x) => sum + Number(x.amount || 0), 0), [dailyRefundedRows])
  const dailyVoidedAmount = useMemo(() => dailyVoidedRows.reduce((sum, x) => sum + Number(x.amount || 0), 0), [dailyVoidedRows])
  const dailySessionRows = useMemo(() => sessions.filter(x => x.session_date && toDateInput(new Date(x.session_date)) === dailyDate), [sessions, dailyDate])
  const dailySessionCharges = useMemo(() => dailySessionRows.filter(x => isCharged(x.billing_status)).reduce((sum, x) => sum + Number(x.session_charge || 0), 0), [dailySessionRows])
  const totalDue = useMemo(() => [...ledger.values()].reduce((a, l) => a + Math.max(0, l.charged - l.paid), 0), [ledger])

  const monthRows = useMemo(() => {
    const m = new Map(); const g = v => { const k = toDateInput(new Date(v)).slice(0, 7); if (!m.has(k)) m.set(k, { k, sessions: 0, charged: 0, collected: 0 }); return m.get(k) }
    sessions.forEach(x => { const row = g(x.session_date); row.sessions++; if (isCharged(x.billing_status)) row.charged += Number(x.session_charge || 0) })
    payments.forEach(x => { if (x.status === 'completed') g(x.payment_date).collected += Number(x.amount) })
    return [...m.values()].sort((a, b) => a.k < b.k ? 1 : -1)
  }, [sessions, payments])
  const thisMonth = monthRows.find(x => x.k === toDateInput(new Date()).slice(0, 7))
  const owing = useMemo(() => [...ledger.values()].filter(l => l.charged > l.paid).length, [ledger])
  const monthTotal = key => monthRows.reduce((sum, x) => sum + x[key], 0)

  const dash = useMemo(() => {
    const [from, to] = periodRange(dashPeriod); const inR = v => { const d = new Date(v); return d >= from && d < to }
    const ss = sessions.filter(x => inR(x.session_date)), pays = payments.filter(x => x.status === 'completed' && inR(x.payment_date))
    const seen = new Set(ss.map(x => x.patient_id)), collected = pays.reduce((a, x) => a + Number(x.amount), 0)
    const charged = ss.filter(x => isCharged(x.billing_status)).reduce((a, x) => a + Number(x.session_charge || 0), 0)
    const src = id => { const pt = patientById.get(id); return pt ? (pt.referral_source === 'Other' ? `Other: ${pt.referral_source_other || '—'}` : referralName(pt.referral_source) || 'Not recorded') : '—' }
    const ref = new Map(); const rg = k => { if (!ref.has(k)) ref.set(k, { k, newP: 0, visits: 0, collected: 0 }); return ref.get(k) }
    patients.filter(x => !leads.has(x.id) && inR(x.created_at)).forEach(x => rg(src(x.id)).newP++)
    ss.forEach(x => rg(src(x.patient_id)).visits++); pays.forEach(x => { rg(src(x.patient_id)).collected += Number(x.amount) })
    const th = new Map(); ss.forEach(x => { const k = staffById.get(x.therapist_id)?.full_name || '—'; const r = th.get(k) || { k, visits: 0, charged: 0 }; r.visits++; if (isCharged(x.billing_status)) r.charged += Number(x.session_charge || 0); th.set(k, r) })
    return { newPts: patients.filter(x => !leads.has(x.id) && inR(x.created_at)).length, seen: seen.size, visits: ss.length, collected, charged, avg: seen.size ? Math.round(collected / seen.size) : 0, missed: appts.filter(a => (a.status === 'cancelled' || a.status === 'no_show') && inR(a.scheduled_start)).length, ref: [...ref.values()].sort((a, b) => b.visits - a.visits), th: [...th.values()] }
  }, [dashPeriod, sessions, payments, patients, leads, appts, patientById, staffById])

  const doctors = useMemo(() => [...new Set(patients.map(x => (x.referring_doctor || '').trim()).filter(Boolean))].sort(), [patients])
  const reportRows = useMemo(() => {
    const from = new Date(`${rFrom}T00:00`), to = new Date(`${rTo}T23:59:59`)
    return sessions.filter(x => { const d = new Date(x.session_date); return d >= from && d <= to }).map(x => ({ ...x, pt: patientById.get(x.patient_id), ap: appts.find(a => a.id === x.appointment_id) }))
      .filter(x => (!rPatient || x.patient_id === rPatient) && (!rDoctor || (x.pt?.referring_doctor || '').trim() === rDoctor))
      .sort((a, b) => new Date(a.session_date) - new Date(b.session_date))
  }, [sessions, appts, patientById, rFrom, rTo, rPatient, rDoctor])
  const reportTotal = reportRows.filter(x => isCharged(x.billing_status)).reduce((a, x) => a + Number(x.session_charge || 0), 0)

  function exportCsv() {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const head = ['Date', 'Time', 'Patient', 'Phone', 'Treatment', 'Therapist', 'Charge', 'Billing']
    const rows = reportRows.map(x => [fmtDay(x.session_date), fmtClock(x.session_date), x.pt?.full_name, x.pt?.phone, x.ap?.service_type, staffById.get(x.therapist_id)?.full_name, x.session_charge, billingLabels[x.billing_status] || x.billing_status])
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([[head, ...rows].map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' })); a.download = `moveup-visits-${rFrom}-to-${rTo}.csv`; a.click()
  }

  function exportDailyCsv() {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const head = ['Payment date', 'Patient', 'Amount', 'Method', 'Reference', 'Status', 'Received by']
    const rows = dailyPaymentRows.map(x => [
      new Date(x.payment_date).toLocaleString('en-IN'),
      patientById.get(x.patient_id)?.full_name || '—',
      x.amount,
      methodLabels[x.payment_method] || x.payment_method,
      x.transaction_reference || '',
      x.status,
      staffById.get(x.received_by)?.full_name || (x.received_by === session.user.id ? 'You' : '—')
    ])
    const a = document.createElement('a')
    const url = URL.createObjectURL(new Blob([[head, ...rows].map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }))
    a.href = url
    a.download = `moveup-daily-collections-${dailyDate}.csv`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function openPay(pid) { setPayError(''); setPayForm({ keep: activeTab === 'patients' && !!profileId, patient_id: typeof pid === 'string' ? pid : '', amount: '', payment_method: 'upi', date: todayStr(), transaction_reference: '', notes: '' }) }
  async function savePayment(e) {
    e.preventDefault(); setPayError('')
    const f = payForm, amt = Number(f.amount)
    if (!f.patient_id) { setPayError('Choose a patient.'); return }
    if (!Number.isFinite(amt) || amt <= 0) { setPayError('Enter an amount above 0.'); return }
    setPayBusy(true)
    try {
      const { error } = await supabase.from('payments').insert({ patient_id: f.patient_id, amount: amt, payment_method: f.payment_method, payment_date: new Date(`${f.date}T12:00`).toISOString(), transaction_reference: f.transaction_reference.trim() || null, notes: f.notes.trim() || null, received_by: session.user.id, status: 'completed' })
      if (error) throw error
      setPayForm(null); if (!f.keep) { setActiveTab('payments'); setPayView('payments'); setSearch('') } await loadData(); setNotice('✓ Payment recorded.')
    } catch (error) { setPayError(error.message || 'Could not save the payment.') }
    finally { setPayBusy(false) }
  }
  // Not the set_payment_refund / set_payment_void functions: they refuse practice owners whose role is 'physiotherapist'.
  // On a refund the database adds the date, the person and the audit entry by itself.
  async function markPayment(x, status, reason) {
    const patch = status === 'void'
      ? { status, notes: [x.notes, `Void reason: ${reason}`].filter(Boolean).join('\n') }
      : { status, refund_reason: reason }
    const { data, error } = await supabase.from('payments').update(patch).eq('id', x.id).eq('status', 'completed').select('*').maybeSingle()
    if (!error && !data) throw new Error('This payment was already changed. Refresh the page to see it.')
    if (error) throw error
    setPayments(cur => cur.map(y => y.id === x.id ? { ...y, ...data } : y))
    setNotice(status === 'void' ? '✓ Payment marked void.' : '✓ Payment marked refunded.')
  }

  const pipeline = useMemo(() => {
    const now = new Date()
    return patients.map(pt => {
      const open = appts.filter(a => a.patient_id === pt.id && isOpenStatus(a.status))
      const upcoming = open.filter(a => new Date(a.scheduled_end) >= now).sort((a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start))
      const overdue = open.length - upcoming.length
      const done = sessions.filter(x => x.patient_id === pt.id)
      const last = done.reduce((m, x) => (!m || new Date(x.session_date) > new Date(m)) ? x.session_date : m, null)
      let stage
      if (stops[pt.id]) stage = 'stopped'
      else if (!done.length) stage = open.length ? 'scheduled' : 'new'
      else stage = (upcoming.length || (now - new Date(last)) / 864e5 <= STAGE_DAYS) ? 'active' : 'inactive'
      const l = ledger.get(pt.id) || { charged: 0, paid: 0 }
      return { ...pt, stage, next: upcoming[0] || null, last, done: done.length, overdue, due: l.charged - l.paid }
    })
  }, [patients, appts, sessions, ledger, stops])
  const registered = useMemo(() => pipeline.filter(x => !leads.has(x.id)), [pipeline, leads])
  const firstBooked = pipeline.filter(x => x.stage === 'scheduled').length
  const stageCounts = useMemo(() => { const c = { all: registered.length }; stageOrder.forEach(k => { c[k] = registered.filter(x => x.stage === k).length }); return c }, [registered])
  // Only patients saved before the booking flow can still wait for a first visit here.
  const stages = stageOrder.filter(k => stageCounts[k] || k === 'active' || k === 'inactive' || k === 'stopped')
  const stageRows = useMemo(() => {
    const q = search.toLowerCase()
    return registered.filter(x => (stageFilter === 'all' || x.stage === stageFilter) && matchesSearch(q, x.full_name, patientNo(x), x.phone, x.address, x.referring_doctor))
      .sort((a, b) => stageOrder.indexOf(a.stage) - stageOrder.indexOf(b.stage) || (a.full_name || '').localeCompare(b.full_name || ''))
  }, [registered, stageFilter, search])

  const profileCalendar = useMemo(() => {
    if (!profileId) return null
    const year = calendarMonth.getFullYear(), month = calendarMonth.getMonth()
    const firstDay = new Date(year, month, 1)
    const dayCount = new Date(year, month + 1, 0).getDate()
    const patientSessions = sessions.filter(x => {
      if (x.patient_id !== profileId || !x.session_date) return false
      const d = new Date(x.session_date)
      return d.getFullYear() === year && d.getMonth() === month
    })
    const visitsByDate = new Map()
    patientSessions.forEach(x => { const key = toDateInput(new Date(x.session_date)); visitsByDate.set(key, (visitsByDate.get(key) || 0) + 1) })
    const completedDates = new Set(visitsByDate.keys())
    const monthPrefix = `${year}-${pad(month + 1)}`
    const leaveDates = new Set(leaveDays.filter(x => x.patient_id === profileId && String(x.leave_date).slice(0, 7) === monthPrefix).map(x => String(x.leave_date).slice(0, 10)))
    const apptsByDate = new Map()
    appts.forEach(a => {
      if (a.patient_id !== profileId) return
      const key = toDateInput(new Date(a.scheduled_start))
      if (key.startsWith(monthPrefix)) apptsByDate.set(key, [...(apptsByDate.get(key) || []), a])
    })
    const sessionCharges = patientSessions.filter(x => isCharged(x.billing_status)).reduce((sum, x) => sum + Number(x.session_charge || 0), 0)
    const paymentsReceived = payments.filter(x => {
      if (x.patient_id !== profileId || x.status !== 'completed' || !x.payment_date) return false
      const d = new Date(x.payment_date)
      return d.getFullYear() === year && d.getMonth() === month
    }).reduce((sum, x) => sum + Number(x.amount || 0), 0)
    const totalCells = Math.ceil((firstDay.getDay() + dayCount) / 7) * 7
    const cells = Array.from({ length: totalCells }, (_, index) => {
      const day = index - firstDay.getDay() + 1
      if (day < 1 || day > dayCount) return { key: `blank-${index}`, empty: true }
      const date = new Date(year, month, day), dateKey = toDateInput(date)
      const visitCount = visitsByDate.get(dateKey) || 0
      const dayAppts = apptsByDate.get(dateKey) || []
      const open = dayAppts.find(a => isOpenStatus(a.status)), missed = dayAppts.find(a => a.status === 'cancelled' || a.status === 'no_show')
      const onLeave = leaveDates.has(dateKey)
      // Green wins. A date is red when leave is marked, or by itself when its visit was cancelled or missed and no other visit is left on it.
      const status = visitCount ? 'visit' : onLeave || (missed && !open) ? 'leave' : open && new Date(open.scheduled_end) < new Date() ? 'unclosed' : 'empty'
      const text = { visit: 'visited', leave: onLeave ? 'leave' : missed?.status === 'no_show' ? 'no-show' : 'visit cancelled', unclosed: 'visit not closed yet', empty: open ? 'visit booked' : 'no visit' }[status]
      return { key: dateKey, day, dateKey, status, text, open, missed, onLeave, visitCount, isToday: dateKey === todayStr() }
    })
    return {
      monthLabel: firstDay.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
      cells,
      visitedDays: completedDates.size,
      completedSessions: patientSessions.length,
      // Days after the patient stopped treatment are red, but the patient did not miss them.
      missedDays: cells.filter(x => x.status === 'leave' && (x.onLeave || !x.missed.treatment_stop_id)).length,
      clashes: cells.filter(x => x.status === 'leave' && x.open),
      sessionCharges,
      paymentsReceived
    }
  }, [profileId, calendarMonth, sessions, leaveDays, payments, appts])

  function goTab(tab) { setReport(null); setActiveTab(tab); setSearch(''); setProfileId(null); setSidebarOpen(false) }
  function openProfile(id) {
    const now = new Date()
    setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1))
    setProfileId(id); setProfilePart('overview'); setActiveTab('patients'); setSearch(''); window.scrollTo(0, 0)
  }

  // To make the date of a booked visit red, close that visit. The date then turns red by itself.
  const closeForRed = visit => setReasonFor({ kind: notStarted(visit) ? 'cancelled' : 'no_show', visit })
  async function pressDate({ dateKey, open, missed, onLeave }) {
    if (!profileId || leaveBusy) return
    if (!onLeave && open) { closeForRed(open); return }
    if (!onLeave && missed) {
      setNotice(`This date is red because the visit was ${missed.status === 'no_show' ? 'a no-show' : 'cancelled'}${missed.cancellation_reason ? ` (${missed.cancellation_reason})` : ''}. It turns green when a visit on this date is completed.`)
      return
    }
    const existing = leaveDays.find(x => x.patient_id === profileId && String(x.leave_date).slice(0, 10) === dateKey)

    setLeaveBusy(true)
    setNotice('')
    try {
      if (existing) {
        const { error } = await supabase.from('patient_leave_days').delete().eq('id', existing.id)
        if (error) throw error
        setLeaveDays(rows => rows.filter(x => x.id !== existing.id))
        setNotice(missed && !open ? '✓ Leave mark removed. The date stays red because its visit was cancelled or missed.' : '✓ Leave mark removed.')
      } else {
        const { data, error } = await supabase.from('patient_leave_days')
          .insert({ patient_id: profileId, leave_date: dateKey, created_by: session.user.id })
          .select('id, patient_id, leave_date, note, created_by, created_at').single()
        if (error) throw error
        setLeaveDays(rows => [...rows, data])
        setNotice('✓ Leave day marked.')
      }
    } catch (error) {
      setNotice(`Could not update this date: ${error.message || 'Please try again.'}`)
    } finally {
      setLeaveBusy(false)
    }
  }

  // slot: { therapist_id, date, time } from an empty time on the day board
  function openAppt(patientId, appt, slot) {
    setAError(''); setAAck(false); setOverlapReason('')
    if (appt) {
      const d = new Date(appt.scheduled_start), e = new Date(appt.scheduled_end)
      setAForm({ keep: ['patients', 'requests'].includes(activeTab), id: appt.id, patient_id: appt.patient_id, date: toDateInput(d), time: toTimeInput(d), duration: String(Math.round((e - d) / 60000)), therapist_id: appt.therapist_id || session.user.id, diagnosis: planFor(appt.patient_id)?.diagnosis || '', fixDiagnosis: false, service_type: appt.service_type, visit_type: appt.visit_type, visit_address: appt.visit_address })
    } else if (slot) {
      const visitType = therapistOptions('home').some(x => x.id === slot.therapist_id) ? 'home' : 'clinic'
      setAForm({ keep: false, id: null, fromSlot: true, patient_id: patientId || '', ...slot, duration: '60', ...treatmentStart(patientId), visit_type: visitType, visit_address: addressFor(visitType, patientId) })
    } else {
      const pt = patientById.get(patientId)
      setAForm({ keep: ['patients', 'requests'].includes(activeTab), id: null, patient_id: patientId || '', date: '', time: '', duration: '60', therapist_id: therapistFor('home', pt?.assigned_therapist), ...treatmentStart(patientId), visit_type: 'home', visit_address: pt?.address || '' })
    }
  }
  function closeAppt() { if (!aBusy) setAForm(null) }
  function setA(key, value) {
    setAForm(p => {
      const n = { ...p, [key]: value }
      if (key === 'patient_id') Object.assign(n, { therapist_id: n.fromSlot ? n.therapist_id : therapistFor(n.visit_type, patientById.get(value)?.assigned_therapist) }, treatmentStart(value))
      if (key === 'visit_type') n.therapist_id = therapistFor(value, n.therapist_id)
      if (key === 'patient_id' || key === 'visit_type') n.visit_address = addressFor(n.visit_type, n.patient_id)
      return n
    })
    setAAck(false)
  }

  function showOverlap(clash) {
    const who = clash ? ` (${patientById.get(clash.patient_id)?.full_name || 'patient'}, ${fmtClock(clash.scheduled_start)})` : ''
    setAError(`This therapist already has a visit at this time${who}. Choose another time, or write a reason below to book anyway.`)
    setAAck(true)
  }

  async function saveAppt(e) {
    e.preventDefault(); setAError('')
    const f = aForm
    if (!f.patient_id) { setAError('Choose a patient.'); return }
    if (!f.date || !f.time) { setAError('Choose a date and start time.'); return }
    if (!f.service_type) { setAError('Choose at least one treatment.'); return }
    if (f.visit_address.trim().length < 3) { setAError('Enter the visit address.'); return }
    const start = new Date(`${f.date}T${f.time}`)
    if (Number.isNaN(start.getTime())) { setAError('That date or time is not valid.'); return }
    const end = new Date(start.getTime() + Number(f.duration) * 60000)
    // Same rule as the database: every visit except a cancelled one keeps the therapist's time.
    const clash = appts.find(a => a.id !== f.id && a.status !== 'cancelled' && a.therapist_id === f.therapist_id && new Date(a.scheduled_start) < end && new Date(a.scheduled_end) > start)
    if (clash && !aAck) { showOverlap(clash); return }
    if (aAck && overlapReason.trim().length < 5) { setAError('Write a reason of at least 5 characters to book at the same time.'); return }
    setABusy(true)
    try {
      const isFirstWelcome = !f.id && f.keep
        && !sessions.some(item => item.patient_id === f.patient_id)
        && !appts.some(item => item.patient_id === f.patient_id && isOpenStatus(item.status))
      const row = { patient_id: f.patient_id, therapist_id: f.therapist_id, scheduled_start: start.toISOString(), scheduled_end: end.toISOString(), visit_type: f.visit_type, visit_address: f.visit_address.trim(), service_type: f.service_type }
      const { error } = aAck
        ? await supabase.rpc('owner_book_overlap', { p_appointment_id: f.id, p_patient_id: row.patient_id, p_therapist_id: row.therapist_id, p_start: row.scheduled_start, p_end: row.scheduled_end, p_visit_type: row.visit_type, p_address: row.visit_address, p_treatment: row.service_type, p_reason: overlapReason.trim() })
        : f.id
        ? await supabase.from('appointments').update({ ...row, updated_at: new Date().toISOString() }).eq('id', f.id)
        : await supabase.from('appointments').insert({ ...row, status: 'confirmed' })
      if (error?.code === '23P01') { showOverlap(); return }
      if (error) throw error
      const diagnosisProblem = await saveDiagnosis(f.patient_id, f.diagnosis, f.fixDiagnosis)
      setAForm(null); if (!f.keep) { setActiveTab('appointments'); setSearch(''); setApptFilter('open'); setApptDay(startOfDay(start)) }
      await loadData()
      setNotice((f.id ? '✓ Visit updated.' : '✓ Visit scheduled.') + diagnosisProblem)
      if (isFirstWelcome) {
        const patient = patientById.get(f.patient_id)
        if (patient) openMsg(patient, 'firstVisit', { ...row, status: 'confirmed' })
      }
    } catch (error) { setAError(error.message || 'Could not save the visit.') }
    finally { setABusy(false) }
  }

  async function changeStatus(a, status, reason = null) {
    setNotice('')
    const shouldWelcomeFirstVisit = status === 'confirmed'
      && a.status !== 'confirmed'
      && !sessions.some(item => item.patient_id === a.patient_id)
      && !appts.some(item => item.id !== a.id && item.patient_id === a.patient_id && item.status === 'confirmed')
    const { data, error } = await supabase.rpc('set_appointment_status', { p_appointment_id: a.id, p_status: status, p_reason: reason })
    if (error) {
      if (reason) throw error
      setNotice(`Could not update the visit: ${ruleMessage(error)}`); return
    }
    setAppts(cur => cur.map(x => x.id === a.id ? { ...x, ...data } : x))
    if (status === 'cancelled') setNotice('✓ Visit cancelled.')
    if (status === 'no_show') setNotice('✓ Visit marked as no-show.')
    if (status === 'confirmed') {
      setNotice('✓ Visit confirmed.')
      if (shouldWelcomeFirstVisit) {
        const patient = patientById.get(a.patient_id)
        if (patient) openMsg(patient, 'firstVisit', { ...a, ...data })
      }
    }
  }

  const notStarted = a => new Date(a.scheduled_start) > new Date()
  function askNoShow(a) { setReasonFor({ kind: notStarted(a) ? 'early_no_show' : 'no_show', visit: a }) }
  function reasonSubtitle({ visit, payment }) {
    if (payment) return `${patientById.get(payment.patient_id)?.full_name || 'Patient'} · ${money(payment.amount)}, ${fmtDay(payment.payment_date)}`
    return `${patientById.get(visit.patient_id)?.full_name || 'Patient'} · ${fmtDay(visit.scheduled_start)}, ${fmtClock(visit.scheduled_start)}`
  }

  function openComplete(a) {
    if (notStarted(a)) { setReasonFor({ kind: 'early_complete', visit: a }); return }
    if (mustAssess(assessed[a.patient_id])) { setAssessing({ id: a.patient_id, name: patientById.get(a.patient_id)?.full_name || 'this patient' }); return }
    setCError('')
    setCForm({ appt: a, charge: feeFor(patientById.get(a.patient_id), clinic) ?? '', billing_status: 'billed' })
  }
  async function saveComplete(e) {
    e.preventDefault(); setCError('')
    const { appt, charge, billing_status } = cForm
    const fee = charge === '' ? null : Number(charge)
    if (fee !== null && (!Number.isFinite(fee) || fee < 0)) { setCError('Charge must be a number, 0 or more.'); return }
    if (fee === null && billing_status === 'billed') { setCError('Enter the charge, or choose “No charge”.'); return }
    setCBusy(true)
    try {
      const { error } = await supabase.from('session_records').insert({
        appointment_id: appt.id, patient_id: appt.patient_id, therapist_id: appt.therapist_id || session.user.id,
        session_date: appt.scheduled_start, session_charge: fee, billing_status
      })
      if (error) throw new Error(error.code === '23505' ? 'This visit is already marked completed.' : ruleMessage(error))
      const { error: upErr } = await supabase.from('appointments').update({ status: 'completed', updated_at: new Date().toISOString() }).eq('id', appt.id)
      if (upErr) throw upErr
      setCForm(null)
      await loadData()
      setNotice('✓ Visit marked completed.')
      await openSessionMsg(appt)
    } catch (error) { setCError(error.message || 'Could not complete the visit.') }
    finally { setCBusy(false) }
  }

  function openReport(patientId, date) {
    const day = date ? toDateInput(new Date(date)) : ''
    goTab('reports'); setReport({ patientId, from: day, to: day }); window.scrollTo(0, 0)
  }
  const closeBilling = () => setBillingForm(null)
  const savedBilling = async message => { closeBilling(); await loadData(); setNotice(message) }

  const inProfile = activeTab === 'patients' && profileId ? patientById.get(profileId) : null
  let prof = null
  if (inProfile) {
    const myAppts = appts.filter(a => a.patient_id === inProfile.id).sort((a, b) => new Date(b.scheduled_start) - new Date(a.scheduled_start))
    const events = [
      ...sessions.filter(x => x.patient_id === inProfile.id).map(x => ({ key: 's' + x.id, date: x.session_date, kind: 'visit', sr: x, ap: appts.find(a => a.id === x.appointment_id), charge: isCharged(x.billing_status) ? Number(x.session_charge || 0) : 0, paid: 0 })),
      ...payments.filter(x => x.patient_id === inProfile.id).map(x => ({ key: 'p' + x.id, date: x.payment_date, kind: 'payment', pay: x, charge: 0, paid: x.status === 'completed' ? Number(x.amount) : 0 }))
    ].sort((a, b) => new Date(a.date) - new Date(b.date))
    let bal = 0; events.forEach(e => { bal += e.charge - e.paid; e.bal = bal })
    const charged = events.reduce((a, e) => a + e.charge, 0), paid = events.reduce((a, e) => a + e.paid, 0)
    const mySessions = sessionsByPatient.get(inProfile.id) || [], myPlans = plansByPatient.get(inProfile.id) || []
    const pipe = pipeline.find(x => x.id === inProfile.id)
    prof = { mySessions, myPlans, progress: progressFor(inProfile.id), numbers: numberSessions(mySessions, myPlans), settled: settleSessions(mySessions, payments.filter(x => x.patient_id === inProfile.id)), pt: inProfile, stage: pipe?.stage || 'new', next: pipe?.next || null, coming: myAppts.filter(a => isOpenStatus(a.status) && new Date(a.scheduled_end) >= new Date()).reverse(), myAppts, events: [...events].reverse(), charged, paid, due: charged - paid, done: events.filter(e => e.kind === 'visit').length, upcoming: myAppts.filter(a => isOpenStatus(a.status) && new Date(a.scheduled_end) >= new Date()).length, missed: myAppts.filter(a => a.status === 'cancelled' || a.status === 'no_show').length }
  }
  const titles = { analytics: 'Analytics', team: 'Team and roles', activity: 'Attendance and check-ins', dashboard: 'Dashboard', requests: 'Bookings', patients: 'Patients', appointments: 'Appointments', payments: 'Payments', reports: 'Reports' }
  const matchingAppts = appts.filter(a => matchesSearch(search, patientById.get(a.patient_id)?.full_name, patientById.get(a.patient_id)?.phone, a.service_type, staffById.get(a.therapist_id)?.full_name))
  const boardVisits = matchingAppts.map(a => ({ id: a.id, start: a.scheduled_start, end: a.scheduled_end, patient: patientById.get(a.patient_id)?.full_name || 'Patient', therapistId: a.therapist_id, therapist: staffById.get(a.therapist_id)?.full_name, status: a.status }))
  const showVisit = id => { setPickedVisit(id); setTimeout(() => document.getElementById(`visit-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })) }
  const shownAppts = apptView === 'list' ? filteredAppts : apptView === 'week' ? matchingAppts.filter(a => +weekStart(startOfDay(a.scheduled_start)) === +weekStart(apptDay)) : matchingAppts.filter(a => sameDay(a.scheduled_start, apptDay)).sort((a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start))
  const recordCount = activeTab === 'appointments' ? shownAppts.length : activeTab === 'payments' ? (payView === 'balances' ? balanceRows.length : payView === 'monthly' ? monthRows.length : payView === 'payments' ? paymentRows.length : dailyPaymentRows.length) : stageRows.length
  // Search in the page head. It opens the person where the work on them is done.
  const findBooking = x => { goTab('requests'); setSearch(`${x.patient_name} ${x.phone}`); window.scrollTo(0, 0) }
  const waiting = new Set(openRequests.map(x => x.patient_id))
  const people = [
    ...pipeline.filter(x => !waiting.has(x.id)).map(x => ({ key: x.id, name: x.full_name, phone: x.phone, find: [patientNo(x), x.address, x.referring_doctor], detail: patientNo(x), where: stageLabels[x.stage], tone: `s-${x.stage}`, onOpen: () => openProfile(x.id) })),
    ...[...openRequests, ...dismissedRequests.filter(x => !x.patient_id)].map(x => ({ key: x.id, name: x.patient_name, phone: x.phone, find: [x.area, x.service, x.notes], detail: problemText(x.service, x.body_side),
      ...x.status === 'cancelled' ? { where: 'Dismissed', tone: 'cancelled' } : { where: `Call: ${callText(x)}`, tone: isDue(x) ? 'requested' : 's-scheduled' }, onOpen: () => findBooking(x) }))
  ]
  const noticeOk = notice.startsWith('✓')

  const actionsOf = (a, pt, sr) => isOpenStatus(a.status)?<div className="appt-actions"><button type="button" className={notStarted(a)?'admin-mini':'admin-mini primary'} onClick={()=>openComplete(a)}>Mark completed</button><button type="button" className="admin-mini" onClick={()=>openAppt(null,a)}>Edit</button>{a.status==='requested'&&<button type="button" className="admin-mini" onClick={()=>changeStatus(a,'confirmed')}>Confirm</button>}<RowMenu label={pt?.full_name||'this visit'} items={[{label:'Cancel visit',danger:true,onClick:()=>setReasonFor({kind:'cancelled',visit:a})},{label:'Mark no-show',danger:true,onClick:()=>askNoShow(a)}]}/></div>:a.status==='completed'&&sr?<div className="appt-actions"><button type="button" className="admin-mini" onClick={()=>openSessionMsg(a)}>WhatsApp</button><button type="button" className="admin-mini" onClick={()=>openReport(a.patient_id,sr.session_date)}>Report</button></div>:null
  const beside = look === 'blue' && activeTab === 'appointments' && apptView === 'day', shown = beside && shownVisit(shownAppts, pickedVisit)
  const shownPatient = shown && patientById.get(shown.patient_id), shownCard = shown && cardByPatient.get(shown.patient_id), shownSession = shown && sessionByAppt.get(shown.id)

  return <div className="admin-app">
    <button
      type="button"
      className={sidebarOpen ? 'admin-sidebar-backdrop is-open' : 'admin-sidebar-backdrop'}
      aria-label="Close navigation menu"
      aria-hidden={!sidebarOpen}
      tabIndex={sidebarOpen ? 0 : -1}
      onClick={() => setSidebarOpen(false)}
    />
    <aside id="moveup-admin-navigation" className={sidebarOpen ? 'admin-sidebar is-open' : 'admin-sidebar'} aria-label="Admin navigation">
      <img src={moveupLogo} alt="MoveUp Physiotherapy"/>
      <span className="nav-group">Daily work</span>
      <button className={activeTab==='dashboard'?'selected':''} onClick={()=>goTab('dashboard')}><LayoutDashboard size={18}/> Dashboard</button>
      <button className={activeTab==='requests'?'selected':''} onClick={()=>goTab('requests')}><ClipboardList size={18}/> Bookings <b className={dueCount?'is-waiting':''}>{dueCount}</b></button>
      <button className={activeTab==='appointments'?'selected':''} onClick={()=>goTab('appointments')}><CalendarDays size={18}/> Appointments <b>{openAppts}</b></button>
      <button className={activeTab==='patients'?'selected':''} onClick={()=>goTab('patients')}><Users size={18}/> Patients <b>{registered.length}</b></button>
      <span className="nav-group">Money and reports</span>
      <button className={activeTab==='payments'?'selected':''} onClick={()=>goTab('payments')}><Wallet size={18}/> Payments</button>
      <button className={activeTab==='reports'?'selected':''} onClick={()=>goTab('reports')}><FileText size={18}/> Reports</button>
      <button className={activeTab==='analytics'?'selected':''} onClick={()=>goTab('analytics')}><BarChart3 size={18}/> Analytics</button>
      <span className="nav-group">Team</span>
      <button className={activeTab==='activity'?'selected':''} onClick={()=>goTab('activity')}><Clock size={18}/> Attendance</button>
      <button className={activeTab==='team'?'selected':''} onClick={()=>goTab('team')}><UserCog size={18}/> Team and roles</button>
      {onSwitchRole&&<button onClick={onSwitchRole}><Repeat2 size={18}/> Switch role</button>}
      <LookSwitch/>
      <div className="nav-person"><strong>{greetingName||'MoveUp Team'}</strong><small>Clinic owner</small></div>
      <button className="admin-logout" onClick={onSignOut}><LogOut size={17}/> Sign out</button>
    </aside>
    <main className="admin-main">
      <header className="admin-top">
        <div className="admin-top-heading">
          <button
            type="button"
            className="admin-menu-toggle"
            aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={sidebarOpen}
            aria-controls="moveup-admin-navigation"
            onClick={() => setSidebarOpen(value => !value)}
          >
            {sidebarOpen ? <X size={21}/> : <Menu size={21}/>}
          </button>
          <div>
            <h1>{prof?prof.pt.full_name:titles[activeTab]}</h1>
            <p>{new Date().toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'})}</p>
          </div>
        </div>
        <PersonSearch people={people} value={search} onChange={setSearch} busy={dataBusy} onNew={()=>openBooking()}/>
        <div className="admin-top-actions">
          <NotificationBell userId={session.user.id} onOpen={item=>{if(item.notification_type==='visit_check_in'){setActivityView('home');setActivityDate(new Date(item.created_at));setActivityReload(n=>n+1);goTab('activity')}}}/>
          <button className="admin-refresh" aria-label="Refresh" onClick={()=>{loadData();setActivityReload(n=>n+1)}} disabled={dataBusy}><RefreshCw size={16} className={dataBusy?'spin':''}/> <span>Refresh</span></button>
        </div>
      </header>
      {['requests','appointments','patients'].includes(activeTab)&&!prof&&<section className="admin-stats">
        {activeTab==='appointments' ? <>
          <article><span><CalendarDays/></span><div><small>Total appointments</small><strong>{appts.length}</strong></div></article>
          <article><span><Clock3/></span><div><small>Upcoming / open</small><strong>{openAppts}</strong></div></article>
          <article><span><CheckCircle2/></span><div><small>Completed</small><strong>{appts.filter(item=>item.status==='completed').length}</strong></div></article>
        </> : activeTab==='patients' ? <>
          <article><span><Users/></span><div><small>Registered patients</small><strong>{registered.length}</strong></div></article>
          <article><span><CalendarDays/></span><div><small>First visit scheduled</small><strong>{firstBooked}</strong></div></article>
          <article><span><Activity/></span><div><small>In treatment</small><strong>{stageCounts.active}</strong></div></article>
        </> : <>
          <article><span><ClipboardList/></span><div><small>To call today</small><strong>{dueCount}</strong></div></article>
          <article><span><Clock3/></span><div><small>To call later</small><strong>{openRequests.length-dueCount}</strong></div></article>
          <article><span><Users/></span><div><small>Registered patients</small><strong>{registered.length}</strong></div></article>
        </>}
      </section>}
      {notice&&<div className={noticeOk?'admin-notice ok':'admin-notice'}>{noticeOk?<CheckCircle2 size={16}/>:<AlertCircle size={16}/>}{notice.replace(/^✓ /,'')}</div>}
      {activeTab==='payments'&&payView!=='daily'&&<section className="pay-sum" aria-label="Money at a glance">
        <div className="is-due"><small>Still to collect</small><strong>{money(totalDue)}</strong><span>{owing===1?'from 1 patient':`from ${owing} patients`}</span></div>
        <div><small>Collected this month</small><strong>{money(thisMonth?.collected||0)}</strong><span>{new Date().toLocaleDateString('en-IN',{month:'long',year:'numeric'})}</span></div>
        <div><small>Charged this month</small><strong>{money(thisMonth?.charged||0)}</strong><span>{thisMonth?.sessions||0} {thisMonth?.sessions===1?'session':'sessions'}</span></div>
      </section>}
      {['requests','appointments','patients','payments'].includes(activeTab)&&!prof&&<div className="admin-toolbar">
        {activeTab==='appointments'&&apptView==='list'&&<select className="appt-filter" value={apptFilter} onChange={e=>setApptFilter(e.target.value)} aria-label="Filter visits"><option value="open">Upcoming / open</option><option value="completed">Completed</option><option value="closed">Cancelled / no-show</option><option value="all">All visits</option></select>}
        {activeTab==='appointments'&&<ViewSwitch view={apptView} onView={setApptView}/>}
        {activeTab!=='requests'&&<span>{recordCount} {recordCount===1?'record':'records'}</span>}
        {activeTab==='requests'&&<>
          <button type="button" className="admin-primary admin-add" onClick={()=>openBooking()}><Plus size={16}/> New booking</button>
          <div className="toolbar-second"><button type="button" className="admin-mini" onClick={()=>openAppt('')}><CalendarDays size={15}/> Appointment for an old patient</button><button type="button" className="admin-mini" onClick={()=>openMonthlySchedule('')}><CalendarDays size={15}/> Set monthly schedule</button>
          <label className="monthly-toolbar-month">Month<input type="month" min={currentMonthValue()} value={scheduleMonth} onChange={e=>setScheduleMonth(e.target.value)}/></label>
          <button type="button" className="admin-mini primary" disabled={monthlyBusy||!activeMonthlySchedules} onClick={generateForAllScheduledPatients}>{monthlyBusy?'Generating…':`Generate for all (${activeMonthlySchedules})`}</button></div>
        </>}
      {activeTab==='payments'&&<><select className="appt-filter" value={payView} onChange={e=>setPayView(e.target.value)} aria-label="Payments view"><option value="balances">Patient balances</option><option value="payments">All payments</option><option value="daily">Daily collections</option><option value="monthly">By month</option></select>{payView==='daily'&&<><label className="daily-date-filter">Date<input type="date" value={dailyDate} onChange={e=>setDailyDate(e.target.value)}/></label><button type="button" className="admin-mini primary" onClick={()=>window.print()}><Printer size={14}/> Print closing</button><button type="button" className="admin-mini" onClick={exportDailyCsv} disabled={!dailyPaymentRows.length}><Download size={14}/> CSV</button></>}<button type="button" className="admin-mini" onClick={()=>setBillingForm({kind:'settings'})}>{clinicFee(clinic)?`Usual fee ${money(clinicFee(clinic))}`:'Set usual fee'}</button><button type="button" className="admin-primary admin-add" onClick={openPay}><Plus size={16}/> Record payment</button></>}</div>}



      {activeTab==='appointments'&&apptView==='day'&&<div className="beside"><DayBoard day={apptDay} onDay={day=>{setApptDay(day);setPickedVisit(null)}} selected={beside?shown?.id:pickedVisit} onPick={showVisit} visits={boardVisits}
        therapists={search?[]:assignable} onBook={(therapist_id,start)=>openAppt('',null,{therapist_id,date:toDateInput(start),time:toTimeInput(start)})}/>
        {beside&&<SidePanel label="Visit details" empty={!shown&&(dataBusy?'Loading visits…':'No visits on this day.')} {...shown&&{
          name:shownPatient?.full_name||'Patient',onName:shownPatient&&(()=>openProfile(shownPatient.id)),phone:shownPatient?.phone,address:shown.visit_type==='clinic'?'':shown.visit_address,
          chips:<><span className={`admin-status ${shown.status}`}>{statusLabels[shown.status]||shown.status}</span><span className="role-tag">{visitTypeLabels[shown.visit_type]}</span></>,
          facts:[['Time',`${fmtClock(shown.scheduled_start)} to ${fmtClock(shown.scheduled_end)}`,fmtDay(shown.scheduled_start)],['Therapist',staffById.get(shown.therapist_id)?.full_name||'Not chosen'],['Treatment',shown.service_type],
            ['Diagnosis',planFor(shown.patient_id)?.diagnosis],['Problem',shownCard&&problemText(shownCard.service,shownCard.body_side),shownCard?.notes],['Address',shown.visit_type!=='clinic'&&shown.visit_address],
            ['Charge',shownSession&&(shownSession.session_charge!=null?money(shownSession.session_charge):'Not set'),shownSession&&(billingLabels[shownSession.billing_status]||shownSession.billing_status)],['Reason',(shown.status==='cancelled'||shown.status==='no_show')&&shown.cancellation_reason]],
          children:actionsOf(shown,shownPatient,shownSession)}}/>}</div>}
      {activeTab==='appointments'&&apptView==='week'&&<WeekBoard visits={boardVisits} day={apptDay} onDay={setApptDay} onOpenDay={day=>{setApptDay(day);setPickedVisit(null);setApptView('day')}}
        onPick={visit=>{setApptDay(startOfDay(visit.start));setApptView('day');showVisit(visit.id)}}/>}

      {activeTab==='appointments'&&apptView!=='week'&&<div className={beside?'admin-table-wrap has-panel':'admin-table-wrap'}><table className="admin-table">
        <thead><tr><th>When</th><th>Patient</th><th>Treatment</th><th>Therapist</th><th>Visit address</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{shownAppts.map(a=>{ const pt=patientById.get(a.patient_id); const sr=sessionByAppt.get(a.id); return <tr key={a.id} id={`visit-${a.id}`} className={pickedVisit===a.id?'is-picked':''}>
          <td>{apptView==='day'?<><strong>{fmtClock(a.scheduled_start)}</strong><small>to {fmtClock(a.scheduled_end)}</small></>:<><strong>{fmtDay(a.scheduled_start)}</strong><small>{fmtClock(a.scheduled_start)} – {fmtClock(a.scheduled_end)}</small></>}</td>
          <td>{pt?<button type="button" className="linklike" onClick={()=>openProfile(pt.id)}>{pt.full_name}</button>:'—'}<small>{pt?.phone||''}</small></td>
          <td>{a.service_type}{(card=>(card||planFor(a.patient_id))&&<small>{[card&&problemText(card.service,card.body_side)+(card.notes?`: ${card.notes}`:''),planFor(a.patient_id)?.diagnosis].filter(Boolean).join(' · ')}</small>)(cardByPatient.get(a.patient_id))}</td>
          <td>{staffById.get(a.therapist_id)?.full_name||'—'}</td>
          <td>{a.visit_address}</td>
          <td><span className={`admin-status ${a.status}`}>{statusLabels[a.status]||a.status}</span>{a.status==='completed'&&sr&&<small>{sr.session_charge!=null&&`${money(sr.session_charge)} · `}{billingLabels[sr.billing_status]||sr.billing_status}</small>}{(a.status==='cancelled'||a.status==='no_show')&&a.cancellation_reason&&<small>{a.cancellation_reason}</small>}</td>
          <td>{actionsOf(a,pt,sr)||'—'}</td>
        </tr>})}{!shownAppts.length&&<tr><td colSpan="7" className="admin-empty">{dataBusy?'Loading visits…':apptView==='day'?'No visits on this day.':'No visits here yet. Add new appointments from the Bookings tab.'}</td></tr>}</tbody>
      </table></div>}

      {activeTab==='requests'&&<BookingList open={openRequests} dismissed={dismissedRequests} search={search} busy={dataBusy} canBook canLead
        onAppointment={x=>x.patient_id?openAppt(x.patient_id):openBooking(x,'appointment')} onCallLater={x=>openBooking(x,'later')} onDismiss={setDismissing}/>}

      {prof&&<div className="profile" data-part={look==='blue'?profilePart:undefined}>
        <nav className="crumbs no-print" aria-label="Where you are"><button type="button" onClick={()=>setProfileId(null)}><ChevronLeft size={18}/> All patients</button></nav>
        <p className="print-only">MoveUp Physiotherapy — patient statement · printed {new Date().toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}</p>
        <div className="profile-card">
          <div className="profile-id"><h2 className="print-only">{prof.pt.full_name}</h2><strong className="no-print">{patientNo(prof.pt)}</strong><span className={prof.stage==='stopped'?'admin-status s-stopped no-print':`admin-status s-${prof.stage}`}>{stageLabels[prof.stage]}</span></div>
          {stops[prof.pt.id]&&<div className="stopped-note no-print"><AlertCircle size={16}/><span>{stoppedText(stops[prof.pt.id])}.</span><button type="button" className="admin-mini" onClick={()=>setStopping({patient:prof.pt,stop:stops[prof.pt.id]})}>Restart treatment</button></div>}
          {look==='blue'&&<div className="profile-tabs no-print" role="group" aria-label="Part of the patient record">{[['overview','Overview'],['assessment','Assessment'],['visits','Visits'],['payments','Payments'],['details','Details']].map(([key,label])=><button key={key} type="button" aria-pressed={profilePart===key} onClick={()=>setProfilePart(key)}>{label}</button>)}</div>}
          <dl className="facts no-print">
            {cardByPatient.has(prof.pt.id)&&<div><dt>Problem</dt><dd>{(card=>problemText(card.service,card.body_side)+(card.notes?`: ${card.notes}`:''))(cardByPatient.get(prof.pt.id))}</dd></div>}
            <div><dt>Diagnosis</dt><dd>{planFor(prof.pt.id)?.diagnosis||'Not assessed yet'}</dd></div>
            <div><dt>Treatment</dt><dd>{treatmentStart(prof.pt.id).service_type||'Not chosen yet'} <button type="button" className="linklike" onClick={()=>mustAssess(assessed[prof.pt.id])?setAssessing({id:prof.pt.id,name:prof.pt.full_name}):setTreating(true)}>Edit treatment</button></dd></div>
            <div><dt>Session fee</dt><dd>{feeFor(prof.pt,clinic)==null?'Not set':`${money(feeFor(prof.pt,clinic))}${prof.pt.default_session_fee==null?' (usual fee)':''}`}</dd></div>
            <div><dt>Phone</dt><dd><a href={`tel:${prof.pt.phone}`}>{prof.pt.phone}</a></dd></div>
            <div className="is-more"><dt>Address</dt><dd>{prof.pt.address||'Not recorded'}</dd></div>
            <div className="is-more"><dt>Found through</dt><dd>{referralText(prof.pt)||'Not recorded'}{prof.pt.referring_doctor?` (${prof.pt.referring_doctor})`:''}</dd></div>
            <div className="is-more"><dt>Patient since</dt><dd>{fmtDate(prof.pt.created_at)}</dd></div>
            <div className="is-more"><dt>Date of birth</dt><dd>{prof.pt.date_of_birth?fmtDate(prof.pt.date_of_birth):'Not recorded'}</dd></div>
          </dl>
          <p className="profile-meta print-only">Patient ID {patientNo(prof.pt)} · {prof.pt.phone}{prof.pt.address?` · ${prof.pt.address}`:''}</p>
          <p className="profile-meta print-only">Referral: {referralText(prof.pt)||'not recorded'}{prof.pt.referring_doctor?` (${prof.pt.referring_doctor})`:''} · Fee {feeFor(prof.pt,clinic)==null?'not set':`${money(feeFor(prof.pt,clinic))} per session${prof.pt.default_session_fee==null?' (usual fee)':''}`} · Patient since {fmtDay(prof.pt.created_at)}{prof.pt.date_of_birth?` · Born ${new Date(prof.pt.date_of_birth).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}`:''}</p>
          {visitScheduleByPatient.get(prof.pt.id)&&<p className="profile-meta monthly-profile-meta">Monthly visits: {WeekdaySummary({weekdays:visitScheduleByPatient.get(prof.pt.id).weekdays})} · {String(visitScheduleByPatient.get(prof.pt.id).visit_time).slice(0,5)} · {visitScheduleByPatient.get(prof.pt.id).duration_minutes} min</p>}
          <div className="appt-actions no-print"><button type="button" className="admin-mini primary" onClick={()=>openMonthlySchedule(prof.pt.id)}>Monthly schedule</button><button type="button" className="admin-mini primary" onClick={()=>openPay(prof.pt.id)}>Record payment</button><button type="button" className="admin-mini" onClick={()=>openMsg(prof.pt,prof.stage==='scheduled'&&prof.next?'firstVisit':prof.stage==='inactive'?'followup':'thanks',prof.next)}>WhatsApp</button><button type="button" className="admin-mini" onClick={()=>openEdit(prof.pt)}>Edit</button><button type="button" className="admin-mini" onClick={()=>openReport(prof.pt.id)}><FileText size={14}/> Session report</button><button type="button" className="admin-mini" onClick={()=>window.print()}><Printer size={14}/> Print statement</button>{!stops[prof.pt.id]&&!leads.has(prof.pt.id)&&<button type="button" className="admin-mini" onClick={()=>setStopping({patient:prof.pt})}>Stop treatment</button>}</div>
        </div>
        <AssessmentCard key={prof.pt.id} role="owner" patientId={prof.pt.id} patientName={prof.pt.full_name} reloadKey={assessed} onChanged={loadData} onTreat={()=>setTreating(true)}/>
        <section className="progress-card" aria-label="Sessions of this course">
          {prof.progress.planned&&<SessionDial done={prof.progress.done} total={prof.progress.planned} label={`${prof.progress.done} of ${prof.progress.planned} sessions completed`}/>}
          {prof.progress.planned?<div><h3>{prof.progress.done} of {prof.progress.planned} sessions completed</h3>
            <progress className="print-only" max={prof.progress.planned} value={Math.min(prof.progress.done,prof.progress.planned)} aria-label="Sessions completed"/>
            <p>{prof.progress.done>prof.progress.planned?`${prof.progress.done-prof.progress.planned} more than planned`:prof.progress.left?`${prof.progress.left} remaining`:'All planned sessions are done'} · course from {fmtDay(`${prof.progress.from}T00:00`)}</p></div>
          :<div><h3>{prof.done} {prof.done===1?'session':'sessions'} completed</h3><p>Enter how many sessions are planned to see how many remain.</p></div>}
          <div className="appt-actions no-print">{prof.progress.planned&&<button type="button" className="admin-mini" onClick={()=>setBillingForm({kind:'plan',patient:prof.pt,plan:prof.progress.plan})}>Change</button>}
            <button type="button" className={prof.progress.planned?'admin-mini':'admin-mini primary'} onClick={()=>setBillingForm({kind:'plan',patient:prof.pt,plan:null,firstDay:firstPlanDay(prof.mySessions,prof.myPlans)})}>{prof.progress.planned?'Start new course':'Plan sessions'}</button></div>
        </section>
        {prof.coming.length>0&&<section className="coming-card no-print" aria-label="Next visits"><h3>Next visits</h3>
          <ul>{prof.coming.slice(0,3).map(a=><li key={a.id}><time><b>{new Date(a.scheduled_start).getDate()}</b>{new Date(a.scheduled_start).toLocaleDateString('en-IN',{month:'short'})}</time>
            <div><strong>{new Date(a.scheduled_start).toLocaleDateString('en-IN',{weekday:'long'})}, {fmtClock(a.scheduled_start)}</strong><small>{staffById.get(a.therapist_id)?.full_name||'No therapist chosen'} · {visitTypeLabels[a.visit_type]}</small></div>
            <button type="button" className="admin-mini" onClick={()=>openAppt(null,a)}>Edit</button></li>)}</ul>
          {prof.coming.length>3&&<p>{prof.coming.length-3} more in {look==='blue'?'Visits':'All visits below'}.</p>}</section>}
        {profileCalendar&&<section className="patient-calendar-card" aria-label="Monthly visit calendar">
          <div className="patient-calendar-heading">
            <div>
              <span className="patient-calendar-eyebrow">PATIENT ATTENDANCE</span>
              <h3>Monthly visit record</h3>
              <p>Completed visits, and days the patient missed or was on leave</p>
            </div>
            <div className="patient-calendar-nav" aria-label="Change calendar month">
              <button type="button" onClick={()=>setCalendarMonth(m=>new Date(m.getFullYear(),m.getMonth()-1,1))} aria-label="Previous month">‹</button>
              <strong>{profileCalendar.monthLabel}</strong>
              <button type="button" onClick={()=>setCalendarMonth(m=>new Date(m.getFullYear(),m.getMonth()+1,1))} aria-label="Next month">›</button>
            </div>
          </div>
          <div className="patient-calendar-stats">
            <div><strong>{profileCalendar.visitedDays}</strong><span>Days visited</span></div>
            <div><strong>{profileCalendar.missedDays}</strong><span>Missed or leave days</span></div>
            <div><strong>{profileCalendar.completedSessions}</strong><span>Completed sessions</span></div>
            <div><strong>{money(profileCalendar.sessionCharges)}</strong><span>Session charges</span></div>
            <div><strong>{money(profileCalendar.paymentsReceived)}</strong><span>Payments received</span></div>
          </div>
          <div className="patient-calendar-legend">
            <span><i className="visit-dot"/> Visited</span>
            <span><i className="leave-dot"/> Leave, cancelled or no-show</span>
            <span><i className="unclosed-dot"/> Visit not closed yet</span>
          </div>
          <div className="patient-calendar-grid patient-calendar-weekdays" aria-hidden="true">
            {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=><span key={day}>{day}</span>)}
          </div>
          <div className="patient-calendar-grid patient-calendar-days">
            {profileCalendar.cells.map(cell=>cell.empty
              ? <span key={cell.key} className="patient-calendar-blank" aria-hidden="true"/>
              : <button
                  key={cell.key}
                  type="button"
                  className={`patient-calendar-day ${cell.status}${cell.isToday?' today':''}`}
                  disabled={cell.status==='visit'||leaveBusy}
                  onClick={()=>pressDate(cell)}
                  title={cell.status==='visit'?'Completed visit':cell.onLeave?'Tap to remove leave mark':cell.open?(notStarted(cell.open)?'Visit booked. Tap to cancel it':'Visit not closed yet. Tap to mark no-show'):cell.missed?'Visit cancelled or no-show':'Tap to mark as leave'}
                  aria-label={`${new Date(`${cell.dateKey}T00:00:00`).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'})}: ${cell.text}`}
                >
                  <span>{cell.day}</span>
                  {cell.visitCount>1&&<small>{cell.visitCount}</small>}
                </button>
            )}
          </div>
          {profileCalendar.clashes.map(cell=><div key={cell.key} className="patient-calendar-clash"><span><AlertCircle size={16}/>{fmtDay(cell.open.scheduled_start)} is marked as leave, but the {fmtClock(cell.open.scheduled_start)} visit is still open.</span>
            <button type="button" className="admin-mini" onClick={()=>closeForRed(cell.open)}>{notStarted(cell.open)?'Cancel visit':'Mark no-show'}</button></div>)}
          <p className="patient-calendar-help">A date turns red by itself when its visit is cancelled or a no-show, and green when it is completed. Tap an empty date to mark leave. If a visit is booked on that date, you are asked to cancel it first.</p>
        </section>}
        <div className="kpi-grid">{[['Visits completed',prof.done],['Upcoming visits',prof.upcoming],['Cancelled / no-show',prof.missed],['Total charged',money(prof.charged)],['Total paid',money(prof.paid)],[prof.due<0?'Advance paid':'Balance due',money(Math.abs(prof.due))]].map(([l,v])=><article key={l} className={`kpi${l==='Balance due'&&prof.due>0?' kpi-due':''}`}><small>{l}</small><strong>{v}</strong></article>)}</div>
        <h2 className="rep-h in-payments">Account statement</h2>
        <div className="admin-table-wrap in-payments"><table className="admin-table"><thead><tr><th>Date</th><th>Details</th><th>Charged</th><th>Paid</th><th>Balance</th></tr></thead><tbody>{prof.events.map(e=><tr key={e.key}>
          <td>{fmtDay(e.date)}<small>{e.kind==='visit'?fmtClock(e.date):''}</small></td>
          <td>{e.kind==='visit'?<><strong>Session {numberText(prof.numbers.get(e.sr.id))}</strong><small>{e.ap?.service_type||'Home visit'} · {staffById.get(e.sr.therapist_id)?.full_name||'—'}</small></>:<><strong>Payment{e.pay.status!=='completed'?` (${e.pay.status==='refunded'?'refunded':'void'}, not counted)`:''}</strong><small>{methodLabels[e.pay.payment_method]||e.pay.payment_method}{e.pay.transaction_reference?` · ${e.pay.transaction_reference}`:''}</small></>}</td>
          <td>{e.kind==='visit'?chargeText(e.sr):'—'}</td>
          <td>{e.kind==='payment'?money(e.pay.amount):'—'}</td>
          <td><strong className={e.bal>0?'due':''}>{e.bal>0?money(e.bal):e.bal<0?`${money(-e.bal)} adv.`:'Settled'}</strong></td>
        </tr>)}{!prof.events.length&&<tr><td colSpan="5" className="admin-empty">No charges or payments yet.</td></tr>}</tbody></table></div>
        <h2 className="rep-h in-visits">All visits</h2>
        <div className="admin-table-wrap in-visits"><table className="admin-table"><thead><tr><th>Date / time</th><th>Treatment</th><th>Therapist</th><th>Status</th><th>Charge</th><th>Payment</th><th className="no-print">Action</th></tr></thead><tbody>{prof.myAppts.map(a=>{ const sr=sessionByAppt.get(a.id); return <tr key={a.id}>
          <td>{fmtDay(a.scheduled_start)}<small>{fmtClock(a.scheduled_start)} – {fmtClock(a.scheduled_end)}</small></td>
          <td>{a.service_type}<small>{a.visit_address}</small></td>
          <td>{staffById.get(a.therapist_id)?.full_name||'—'}</td>
          <td><span className={`admin-status ${a.status}`}>{statusLabels[a.status]||a.status}</span>{sr&&<small>Session {numberText(prof.numbers.get(sr.id))}</small>}{(a.status==='cancelled'||a.status==='no_show')&&a.cancellation_reason&&<small className={a.treatment_stop_id?'no-print':undefined}>{a.cancellation_reason}</small>}</td>
          <td>{sr?chargeText(sr):'—'}</td>
          <td>{sr&&prof.settled.get(sr.id)?<span className={`admin-status ${payClass[prof.settled.get(sr.id)]}`}>{prof.settled.get(sr.id)}</span>:'—'}</td>
          <td className="no-print">{isOpenStatus(a.status)?<div className="appt-actions"><button type="button" className={new Date(a.scheduled_start)<=new Date()?'admin-mini primary':'admin-mini'} onClick={()=>openComplete(a)}>Mark completed</button><button type="button" className="admin-mini" onClick={()=>openAppt(null,a)}>Edit</button></div>:a.status==='completed'&&sr?<div className="appt-actions"><button type="button" className="admin-mini" onClick={()=>openSessionMsg(a)}>WhatsApp</button><button type="button" className="admin-mini" onClick={()=>openReport(prof.pt.id,sr.session_date)}>Report</button>{sr.billing_status!=='package_covered'&&<button type="button" className="admin-mini" onClick={()=>setBillingForm({kind:'charge',patient:prof.pt,session:sr})}>{sr.session_charge==null?'Set charge':'Change charge'}</button>}</div>:'—'}</td>
        </tr>})}{!prof.myAppts.length&&<tr><td colSpan="7" className="admin-empty">No visits yet. Add the appointment from the Bookings tab.</td></tr>}</tbody></table></div>
      </div>}

      {activeTab==='patients'&&!prof&&<>
        <div className="stage-bar" role="tablist" aria-label="Patient stage">
          <button type="button" className={stageFilter==='all'?'stage-chip on':'stage-chip'} onClick={()=>setStageFilter('all')}>All patients <b>{stageCounts.all}</b></button>
          {stages.map(k=><button key={k} type="button" className={stageFilter===k?'stage-chip on':'stage-chip'} onClick={()=>setStageFilter(k)}>{stageLabels[k]} <b>{stageCounts[k]}</b></button>)}
        </div>
        <div className="admin-table-wrap"><table className="admin-table">
          <thead><tr><th>Patient</th><th>Stage</th><th>Next visit</th><th>Last visit</th><th>Sessions</th><th>Balance</th><th>Action</th></tr></thead>
          <tbody>{stageRows.map(x=><tr key={x.id}>
            <td><button type="button" className="linklike" onClick={()=>openProfile(x.id)}>{x.full_name||'—'}</button><small>{patientNo(x)} · {x.phone}</small>{x.overdue>0&&<small className="due">{x.overdue} past visit not closed. Mark completed or no-show.</small>}</td>
            <td><span className={`admin-status s-${x.stage}`}>{stageLabels[x.stage]}</span>{stops[x.id]&&<small>{fmtDay(`${stops[x.id].stopped_on}T00:00`)}: {stops[x.id].reason}</small>}</td>
            <td>{x.next?<>{fmtDay(x.next.scheduled_start)}<small>{fmtClock(x.next.scheduled_start)}</small></>:'—'}</td>
            <td>{x.last?fmtDay(x.last):'—'}</td>
            <td>{(g=>g.planned?<>{g.done} of {g.planned}<i className="course-bar" aria-hidden="true"><b style={{width:`${Math.min(100,g.done/g.planned*100)}%`}}/></i></>:`${x.done} done`)(progressFor(x.id))}</td>
            <td>{x.due>0?<strong className="due">{money(x.due)}</strong>:x.due<0?`${money(-x.due)} advance`:'—'}</td>
            <td><div className="appt-actions"><button type="button" className="admin-mini" onClick={()=>openEdit(x)}>Edit</button><button type="button" className="admin-mini" onClick={()=>openMsg(x,x.stage==='scheduled'&&x.next?'firstVisit':x.stage==='inactive'?'followup':'thanks',x.next)}>WhatsApp</button><RowMenu label={x.full_name} items={[stops[x.id]?{label:'Restart treatment',onClick:()=>setStopping({patient:x,stop:stops[x.id]})}:{label:'Stop treatment',danger:true,onClick:()=>setStopping({patient:x})}]}/></div></td>
          </tr>)}{!stageRows.length&&<tr><td colSpan="7" className="admin-empty">{dataBusy?'Loading patients…':search?'No matching patient. New people are in Bookings or Appointments until their first visit is completed.':'No patients in this stage. People appear here after their first completed visit.'}</td></tr>}</tbody>
        </table></div>
      </>}


      {activeTab==='analytics'&&<Analytics reloadKey={activityReload}/>}

      {activeTab==='activity'&&<TeamActivity view={activityView} onView={setActivityView} date={activityDate} onDate={setActivityDate} reloadKey={activityReload}/>}

      {activeTab==='team'&&<TeamSettings session={session} onChanged={loadData}/>}

      {activeTab==='dashboard'&&<>
        <div className="dash">
        <div className="dash-main">
        <TodayVisits appts={appts} patientById={patientById} busy={dataBusy} onOpenProfile={openProfile} onComplete={openComplete} onSchedule={()=>openAppt('')} onShowOpen={()=>{setApptFilter('open');setApptView('list');goTab('appointments')}}/>
        {birthdaysToday.length>0&&<div className="bday"><strong>🎂 Birthdays today</strong>{birthdaysToday.map(x=><span key={x.id}>{x.full_name} <button type="button" className="admin-mini primary" onClick={()=>openMsg(x,'birthday')}>Send wishes</button></span>)}</div>}
        <section className="dash-card" aria-labelledby="dash-stages"><header><h2 id="dash-stages">Patients by stage</h2></header>
            <div className="stage-list"><button type="button" className="stage-chip" onClick={()=>goTab('requests')}>To call today <b>{dueCount}</b></button><button type="button" className="stage-chip" onClick={()=>{setApptFilter('open');setApptView('list');goTab('appointments')}}>First visit scheduled <b>{firstBooked}</b></button>{stages.filter(k=>k!=='scheduled').map(k=><button key={k} type="button" className="stage-chip" onClick={()=>{setStageFilter(k);goTab('patients')}}>{stageLabels[k]} <b>{stageCounts[k]}</b></button>)}</div></section>
        </div>
        <aside className="dash-side">
          <section className="dash-card" aria-labelledby="dash-money"><header><h2 id="dash-money">Money</h2><select className="appt-filter first" value={dashPeriod} onChange={e=>setDashPeriod(e.target.value)} aria-label="Period">{Object.entries(periodOptions).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></header>
            <p className="dash-big"><strong>{money(dash.collected)}</strong><span>Collected</span></p>
            <dl><div><dt>Charged for visits</dt><dd>{money(dash.charged)}</dd></div><div><dt>Collected per patient seen</dt><dd>{money(dash.avg)}</dd></div><div className={totalDue>0?'is-due':''}><dt>Outstanding (all time)</dt><dd>{money(totalDue)}</dd></div></dl>
            <ul>{[['New patients',dash.newPts],['Patients seen',dash.seen],['Visits completed',dash.visits],['Cancelled / no-show',dash.missed]].map(([l,v])=><li key={l}><strong>{v}</strong>{l}</li>)}</ul></section>
          <section aria-labelledby="dash-therapists"><h2 className="rep-h" id="dash-therapists">By therapist</h2>
            <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Therapist</th><th>Visits</th><th>Charged</th></tr></thead><tbody>{dash.th.map(r=><tr key={r.k}><td><strong>{r.k}</strong></td><td>{r.visits}</td><td>{money(r.charged)}</td></tr>)}{!dash.th.length&&<tr><td colSpan="3" className="admin-empty">No completed visits in this period.</td></tr>}</tbody></table></div></section>
        </aside>
        </div>
        <section>
        <h2 className="rep-h">By referral source</h2>
        <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Source</th><th>New patients</th><th>Visits</th><th>Collected</th></tr></thead><tbody>{dash.ref.map(r=><tr key={r.k}><td><strong>{r.k}</strong></td><td>{r.newP}</td><td>{r.visits}</td><td>{money(r.collected)}</td></tr>)}{!dash.ref.length&&<tr><td colSpan="4" className="admin-empty">Nothing in this period yet.</td></tr>}</tbody></table></div>
        </section>
      </>}

      {activeTab==='payments'&&payView==='balances'&&chargeMissing.length>0&&<div className="admin-notice"><AlertCircle size={16}/><span>{chargeMissing.length} completed {chargeMissing.length===1?'session has':'sessions have'} no charge yet, so {chargeMissing.length===1?'it is':'they are'} not in these totals. Open the patient and press Set charge: {[...new Set(chargeMissing.map(x=>x.patient_id))].slice(0,8).map((id,i)=><span key={id}>{i>0&&', '}<button type="button" className="linklike" onClick={()=>openProfile(id)}>{patientById.get(id)?.full_name||'Patient'}</button></span>)}</span></div>}
      {activeTab==='payments'&&payView==='balances'&&<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Patient</th><th>Sessions</th><th>Charged</th><th>Paid</th><th>Balance due</th><th>Status</th></tr></thead><tbody>{balanceRows.map(x=><tr key={x.id}><td><button type="button" className="linklike" onClick={()=>openProfile(x.id)}>{x.full_name}</button><small>{patientNo(x)} · {x.phone}</small></td><td>{sessionCount.get(x.id)||0}</td><td>{money(x.charged)}</td><td>{money(x.paid)}</td><td><strong className={x.due>0?'due':''}>{x.due>0?money(x.due):x.due<0?`${money(-x.due)} advance`:'Settled'}</strong></td><td><span className={`admin-status ${payClass[accountStatus(x)]}`}>{accountStatus(x)}</span></td></tr>)}{!balanceRows.length&&<tr><td colSpan="6" className="admin-empty">Balances appear after a visit is completed or a payment is recorded.</td></tr>}</tbody></table></div>}

      {activeTab==='payments'&&payView==='payments'&&<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Date</th><th>Patient</th><th>Amount</th><th>Method</th><th>Reference</th><th>Status</th><th>Action</th></tr></thead><tbody>{paymentRows.map(x=><tr key={x.id}><td>{fmtDay(x.payment_date)}</td><td><strong>{patientById.get(x.patient_id)?.full_name||'—'}</strong></td><td>{money(x.amount)}</td><td>{methodLabels[x.payment_method]||x.payment_method}</td><td>{x.transaction_reference||'—'}</td><td><span className={`admin-status ${x.status==='completed'?'completed':'cancelled'}`}>{x.status==='completed'?'Received':x.status==='refunded'?'Refunded':'Void'}</span>{x.status==='refunded'&&x.refund_reason&&<small>{x.refund_reason}</small>}</td><td>{x.status==='completed'?<div className="appt-actions"><button type="button" className="admin-mini danger" onClick={()=>setReasonFor({kind:'refunded',payment:x})}>Refund</button><button type="button" className="admin-mini danger" onClick={()=>setReasonFor({kind:'void',payment:x})}>Void</button></div>:'—'}</td></tr>)}{!paymentRows.length&&<tr><td colSpan="7" className="admin-empty">No payments recorded yet.</td></tr>}</tbody></table></div>}

      {activeTab==='payments'&&payView==='monthly'&&monthRows.length>1&&<section className="analytics-card pay-chart"><h2>Money collected each month</h2>
        <div ref={showLatest} className="month-chart" tabIndex={0} role="group" aria-label="Money collected each month"><ol>{monthRows.slice(0,12).reverse().map(x=><li key={x.k}><span>{money(x.collected)}</span><i aria-hidden="true" style={{height:`${x.collected/Math.max(1,...monthRows.slice(0,12).map(m=>m.collected))*140}px`}}/><small>{new Date(`${x.k}-01T00:00`).toLocaleDateString('en-IN',{month:'short',year:'2-digit'})}</small></li>)}</ol></div></section>}
      {activeTab==='payments'&&payView==='monthly'&&<div className="admin-table-wrap"><table className="admin-table month-table"><thead><tr><th>Month</th><th>Sessions</th><th>Charged</th><th>Collected</th></tr></thead><tbody>{monthRows.map(x=><tr key={x.k}><td><strong>{monthLabel(x.k)}</strong></td><td>{x.sessions}</td><td>{money(x.charged)}</td><td>{money(x.collected)}</td></tr>)}{!monthRows.length&&<tr><td colSpan="4" className="admin-empty">Months appear after a visit is completed or a payment is recorded.</td></tr>}</tbody>{monthRows.length>0&&<tfoot><tr><th scope="row">All months</th><td>{monthTotal('sessions')}</td><td>{money(monthTotal('charged'))}</td><td>{money(monthTotal('collected'))}</td></tr></tfoot>}</table></div>}

      {activeTab==='payments'&&payView==='daily'&&<section className="daily-close-sheet">
        <div className="daily-close-heading">
          <div><span className="admin-eyebrow">MOVEUP PHYSIOTHERAPY · CASHBOOK</span><h2>Daily collections</h2><p>{new Date(`${dailyDate}T00:00:00`).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</p></div>
          <div className="daily-close-brand">MOVEUP <small>PHYSIOTHERAPY</small></div>
        </div>
        <div className="daily-kpi-grid">
          <article className="daily-kpi daily-kpi-primary"><small>Payments received</small><strong>{money(dailyCollected)}</strong><span>{dailyCompletedRows.length} successful {dailyCompletedRows.length===1?'receipt':'receipts'}</span></article>
          <article className="daily-kpi"><small>Visits completed</small><strong>{dailySessionRows.length}</strong><span>Sessions completed on this date</span></article>
          <article className="daily-kpi"><small>Session charges</small><strong>{money(dailySessionCharges)}</strong><span>Billed + unbilled visits</span></article>
          <article className="daily-kpi"><small>Payment entries</small><strong>{dailyPaymentRows.length}</strong><span>All statuses on this date</span></article>
          <article className="daily-kpi"><small>Marked refunded</small><strong>{money(dailyRefundedAmount)}</strong><span>{dailyRefundedRows.length} entr{dailyRefundedRows.length===1?'y':'ies'}</span></article>
          <article className="daily-kpi"><small>Marked void</small><strong>{money(dailyVoidedAmount)}</strong><span>{dailyVoidedRows.length} entr{dailyVoidedRows.length===1?'y':'ies'}</span></article>
        </div>

        <div className="daily-method-section">
          <div className="daily-section-title"><h3>Collection by payment method</h3><span>Completed payments only</span></div>
          <div className="daily-method-grid">{dailyMethodTotals.map(item=><article className="daily-method-card" key={item.method}>
            <span>{item.label}</span><strong>{money(item.amount)}</strong><small>{item.count} {item.count===1?'transaction':'transactions'}</small>
          </article>)}</div>
        </div>

        <div className="daily-transactions">
          <div className="daily-section-title"><h3>Transaction register</h3><span>{dailyPaymentRows.length} entries</span></div>
          <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Time</th><th>Patient</th><th>Amount</th><th>Method</th><th>Reference</th><th>Received by</th><th>Status</th></tr></thead>
            <tbody>{dailyPaymentRows.map(x=><tr key={x.id}>
              <td>{fmtClock(x.payment_date)}</td>
              <td><button type="button" className="linklike" onClick={()=>openProfile(x.patient_id)}>{patientById.get(x.patient_id)?.full_name||'—'}</button></td>
              <td><strong>{money(x.amount)}</strong></td>
              <td>{methodLabels[x.payment_method]||x.payment_method}</td>
              <td>{x.transaction_reference||'—'}</td>
              <td>{staffById.get(x.received_by)?.full_name||(x.received_by===session.user.id?'You':'—')}</td>
              <td><span className={`admin-status ${x.status==='completed'?'completed':x.status==='refunded'?'cancelled':'s-new'}`}>{x.status==='completed'?'Received':x.status==='refunded'?'Refunded':'Void'}</span></td>
            </tr>)}{!dailyPaymentRows.length&&<tr><td colSpan="7" className="admin-empty">No payment entries recorded on this date.</td></tr>}</tbody>
          </table></div>
        </div>

        <div className="daily-close-total"><span>Successful receipts recorded on this date</span><strong>{money(dailyCollected)}</strong></div>
        <div className="daily-accounting-note"><strong>Accounting note:</strong> Payments received are based on payment date and include only entries currently marked “completed”. Session charges are based on completed visit date and include billed + unbilled visits; waived and package-covered visits are excluded from charges. These figures can differ when patients pay later or pay an advance. Refunded and void entries are shown separately. The current database stores the original payment date but not the date a refund was issued, so this report cannot yet show the actual cash-out date of refunds.</div>
        <div className="daily-print-footer"><span>Generated {new Date().toLocaleString('en-IN')}</span><span>MoveUp Physiotherapy · Ahmedabad</span></div>
      </section>}

      {activeTab==='reports'&&<div className="activity-views report-views no-print" role="group" aria-label="Kind of report"><button type="button" aria-pressed={!report} onClick={()=>setReport(null)}>All visits</button><button type="button" aria-pressed={!!report} onClick={()=>setReport(report||{patientId:rPatient,from:'',to:''})}>One patient</button></div>}
      {activeTab==='reports'&&report&&<SessionReport key={`${report.patientId} ${report.from}`} start={report} clinicName={access.clinic_name} settings={clinic} patients={patients} sessions={sessions} plans={sessionPlans} payments={payments} appts={appts} staffById={staffById} diagnosisOf={id=>planFor(id)?.diagnosis}/>}
      {activeTab==='reports'&&!report&&<>
        <div className="admin-toolbar rep-filters no-print"><label>From<input type="date" value={rFrom} onChange={e=>setRFrom(e.target.value)}/></label><label>To<input type="date" value={rTo} onChange={e=>setRTo(e.target.value)}/></label><div className="report-patient-filter"><span>Patient</span><PatientSearchSelect patients={patients} value={rPatient} onChange={setRPatient} placeholder="All patients · search name or phone"/></div><label>Referring doctor<select value={rDoctor} onChange={e=>setRDoctor(e.target.value)}><option value="">All</option>{doctors.map(d=><option key={d}>{d}</option>)}</select></label><button type="button" className="admin-mini primary" onClick={()=>window.print()}><Printer size={14}/> Print</button><button type="button" className="admin-mini" onClick={exportCsv} disabled={!reportRows.length}><Download size={14}/> CSV</button></div>
        <div className="report-sheet"><h2>MoveUp Physiotherapy — visit statement</h2><p>{rFrom===rTo?fmtDay(`${rFrom}T00:00`):`${fmtDay(`${rFrom}T00:00`)} to ${fmtDay(`${rTo}T00:00`)}`}{rPatient&&` · ${patientById.get(rPatient)?.full_name}`}{rDoctor&&` · Referred by ${rDoctor}`}</p>
        <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Date</th><th>Patient</th><th>Treatment</th><th>Therapist</th><th>Charge</th></tr></thead><tbody>{reportRows.map(x=><tr key={x.id}><td>{fmtDay(x.session_date)}<small>{fmtClock(x.session_date)}</small></td><td><strong>{x.pt?.full_name||'—'}</strong></td><td>{x.ap?.service_type||'—'}</td><td>{staffById.get(x.therapist_id)?.full_name||'—'}</td><td>{chargeText(x)}</td></tr>)}{!reportRows.length&&<tr><td colSpan="5" className="admin-empty">No completed visits in this range.</td></tr>}</tbody></table></div>
        <p className="rep-total"><strong>{reportRows.length}</strong> visits · Total charged <strong>{money(reportTotal)}</strong></p></div>
      </>}

      <p className="admin-footnote"><CheckCircle2 size={15}/> Signed in as {session.user.email}. Only your clinic’s team can see these records.</p>
    </main>
    <nav className="admin-tabbar" aria-label="Quick navigation">
      {[['dashboard','Home',LayoutDashboard],['requests','Bookings',ClipboardList,dueCount],['appointments','Visits',CalendarDays],['patients','Patients',Users],['payments','Payments',Wallet]].map(([tab,label,Icon,count])=><button key={tab} type="button" aria-current={activeTab===tab?'page':undefined} onClick={()=>{goTab(tab);window.scrollTo(0,0)}}><Icon size={21}/><span>{label}</span>{count>0&&<b aria-label={`${count} new`}>{count}</b>}</button>)}
    </nav>

    {pForm&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)closeForm()}}><form className="pf-modal" onSubmit={savePatient}>
      <button type="button" className="pf-close" onClick={closeForm} aria-label="Close"><X size={18}/></button>
      <h2>Edit patient</h2>
      <p className="pf-sub">Fields marked optional can stay empty. The doctor’s name is needed only for a doctor referral.</p>
      <div className="pf-grid">
        <label>Full name<input required value={pForm.full_name} onChange={e=>setF('full_name',e.target.value)} maxLength={100}/></label>
        <label>Phone number<input required type="tel" value={pForm.phone} onChange={e=>setF('phone',typePhone(e.target.value))} maxLength={20}/></label>
        <label className="pf-wide">Home visit address<input required value={pForm.address} onChange={e=>setF('address',e.target.value)} placeholder="Full address or area"/></label>
        <label>How did they find MoveUp?<select required value={pForm.referral_source} onChange={e=>setF('referral_source',e.target.value)}><option value="">Choose one</option>{referralChoices(pForm.referral_source).map(o=><option key={o}>{o}</option>)}</select></label>
        <label>{pForm.referral_source==='Hospital referral'?'Hospital or doctor name':'Referring doctor'}<input required={pForm.referral_source==='Doctor referral'} value={pForm.referring_doctor} onChange={e=>setF('referring_doctor',e.target.value)} placeholder={pForm.referral_source==='Doctor referral'?'Doctor’s name':'If any'}/></label>
        {pForm.referral_source==='Other'&&<label className="pf-wide">Describe the referral source<input required value={pForm.referral_source_other} onChange={e=>setF('referral_source_other',e.target.value)}/></label>}
        <label>Fee for one session (₹)<input required={!clinicFee(clinic)} type="number" min="0" step="1" inputMode="numeric" value={pForm.default_session_fee} onChange={e=>setF('default_session_fee',e.target.value)} placeholder={clinicFee(clinic)?String(clinicFee(clinic)):''}/>{clinicFee(clinic)&&<small>Leave empty for the usual fee of {money(clinicFee(clinic))}.</small>}</label>
        <label>Date of birth (optional)<input type="date" max={todayStr()} value={pForm.date_of_birth} onChange={e=>setF('date_of_birth',e.target.value)}/></label>
        <label className="pf-wide">Assigned therapist (optional)<select value={pForm.assigned_therapist} onChange={e=>setF('assigned_therapist',e.target.value)}><option value="">Not assigned</option>{assignable.map(x=><option key={x.id} value={x.id}>{x.full_name}</option>)}{pForm.assigned_therapist&&!assignable.some(x=>x.id===pForm.assigned_therapist)&&<option value={pForm.assigned_therapist}>{staffById.get(pForm.assigned_therapist)?.full_name||'Earlier therapist'} (not active)</option>}</select></label>
        <label className="pf-wide whatsapp-tick"><input type="checkbox" checked={pForm.whatsapp_consent} onChange={e=>setF('whatsapp_consent',e.target.checked)}/>Patient agrees to WhatsApp messages</label>
      </div>
      {pError&&<div className="admin-error"><AlertCircle size={16}/>{pError}</div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={closeForm}>Cancel</button><button className="admin-primary" disabled={pBusy}>{pBusy?'Saving…':'Save patient'}</button></div>
    </form></div>}

    {booking&&<BookingForm key={`${booking.row?.id} ${booking.start}`} role="owner" booking={booking.row} start={booking.start} slot={booking.slot} clinicFee={clinicFee(clinic)} patients={patients} openLeads={openRequests} therapistsFor={therapistOptions} canLead canBook
      onClose={()=>setBooking(null)} onSaved={bookingSaved} onUsePatient={id=>{const {slot}=booking;setBooking(null);openAppt(id,null,slot)}} onOpenLead={row=>openBooking(row,booking.start,booking.slot)}/>}
    {dismissing&&<Sheet title="Dismiss this booking?" intro={`${dismissing.patient_name} · ${dismissing.phone}. The person moves to Dismissed and leaves the call list.`} onClose={()=>setDismissing(null)} onSubmit={dismissBooking} submitLabel="Dismiss"/>}

    {monthlyForm&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!monthlyBusy)setMonthlyForm(null)}}><form className="pf-modal" onSubmit={submitMonthlySchedule}>
      <button type="button" className="pf-close" onClick={()=>!monthlyBusy&&setMonthlyForm(null)} aria-label="Close"><X size={18}/></button>
      <h2>Set monthly visit schedule</h2>
      <p className="pf-sub">Choose a patient’s regular weekly pattern. MoveUp will fill the selected month and save the pattern for future months.</p>
      <div className="pf-grid">
        <div className="pf-wide pf-search-field"><span>Patient</span><PatientSearchSelect patients={patients} value={monthlyForm.patient_id} onChange={value=>{
          const pt=patientById.get(value), saved=visitScheduleByPatient.get(value)
          setMonthlyForm(current=>({...current,
            patient_id:value,
            weekdays:saved?.weekdays?.map(Number)||current.weekdays,
            visit_time:saved?.visit_time?String(saved.visit_time).slice(0,5):current.visit_time,
            duration_minutes:String(saved?.duration_minutes||current.duration_minutes),
            therapist_id:saved?.therapist_id||current.therapist_id,
            visit_type:saved?.visit_type||current.visit_type,
            visit_address:saved?.visit_address||addressFor(current.visit_type,pt?.id),
            ...treatmentStart(value),
            starts_on:(saved?.starts_on && saved.starts_on>=todayStr()) ? saved.starts_on : todayStr()
          }))
        }}/></div>
        <StoppedNote stop={stops[monthlyForm.patient_id]}/>
        <div className="monthly-field pf-wide"><span>Repeat every week on</span><WeekdayPicker value={monthlyForm.weekdays} onChange={value=>setMonthlyForm(current=>({...current,weekdays:value}))}/></div>
        <label>Generate month<input type="month" min={currentMonthValue()} value={monthlyForm.month} onChange={e=>setMonthlyForm(current=>({...current,month:e.target.value}))}/></label>
        <label>First appointment date<input required type="date" min={todayStr()} max={monthEndInput(monthlyForm.month)} value={monthlyForm.starts_on} onChange={e=>setMonthlyForm(current=>({...current,starts_on:e.target.value}))}/></label>
        <label>Appointment time<input required type="time" value={monthlyForm.visit_time} onChange={e=>setMonthlyForm(current=>({...current,visit_time:e.target.value}))}/></label>
        <label>Visit duration<select value={monthlyForm.duration_minutes} onChange={e=>setMonthlyForm(current=>({...current,duration_minutes:e.target.value}))}>{durationOptions.map(m=><option key={m} value={m}>{m} minutes</option>)}</select></label>
        <label>Visit at<select value={monthlyForm.visit_type} onChange={e=>setMonthlyForm(current=>({...current,visit_type:e.target.value,therapist_id:therapistFor(e.target.value,current.therapist_id),visit_address:addressFor(e.target.value,current.patient_id)}))}>{Object.entries(visitTypeLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="pf-wide">Therapist<select value={monthlyForm.therapist_id} onChange={e=>setMonthlyForm(current=>({...current,therapist_id:e.target.value}))}>{therapistOptions(monthlyForm.visit_type,visitScheduleByPatient.get(monthlyForm.patient_id)?.therapist_id).map(x=><option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
        <TreatmentPicker key={monthlyForm.patient_id} current={planFor(monthlyForm.patient_id)?.diagnosis} value={{...monthlyForm,treatment:monthlyForm.service_type}} onChange={({treatment,...v})=>setMonthlyForm(p=>({...p,...v,service_type:treatment??p.service_type}))}/>
        <label className="pf-wide">Visit address<input required value={monthlyForm.visit_address} onChange={e=>setMonthlyForm(current=>({...current,visit_address:e.target.value}))}/></label>
      </div>
      <p className="monthly-setup-note">Changing the time updates every future appointment generated from this patient’s saved schedule. Completed, cancelled and no-show visits are left unchanged. New appointments are generated from the selected start date through month-end; existing visits and marked leave days are skipped.</p>
      {monthlyError&&<div className="admin-error"><AlertCircle size={16}/>{monthlyError}</div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" disabled={monthlyBusy} onClick={()=>setMonthlyForm(null)}>Cancel</button><button className="admin-primary" disabled={monthlyBusy}>{monthlyBusy?'Creating appointments…':'Save schedule & update appointments'}</button></div>
    </form></div>}

    {aForm&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)closeAppt()}}><form className="pf-modal" onSubmit={saveAppt}>
      <button type="button" className="pf-close" onClick={closeAppt} aria-label="Close"><X size={18}/></button>
      <h2>{aForm.id?'Edit visit':'Schedule visit'}</h2>
      <p className="pf-sub">A scheduled visit counts as a session only after you mark it completed.</p>
      <div className="pf-grid">
        <div className="pf-wide pf-search-field"><span>Patient</span><PatientSearchSelect patients={patients} value={aForm.patient_id} onChange={value=>setA('patient_id',value)} disabled={!!aForm.id}/>
          {!aForm.id&&!aForm.patient_id&&<button type="button" className="linklike" onClick={()=>openBooking(null,'appointment',aForm.fromSlot?{therapist_id:aForm.therapist_id,date:aForm.date,time:aForm.time}:undefined)}>New person? Start a booking</button>}</div>
        {!aForm.id&&<StoppedNote stop={stops[aForm.patient_id]}/>}
        <label>Date<input required type="date" value={aForm.date} onChange={e=>setA('date',e.target.value)}/></label>
        <label>Start time<input required type="time" value={aForm.time} onChange={e=>setA('time',e.target.value)}/></label>
        <label>Length<select value={aForm.duration} onChange={e=>setA('duration',e.target.value)}>{durationOptions.map(m=><option key={m} value={m}>{m} minutes</option>)}</select></label>
        <label>Visit at<select value={aForm.visit_type} onChange={e=>setA('visit_type',e.target.value)}>{Object.entries(visitTypeLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="pf-wide">Therapist<select value={aForm.therapist_id} onChange={e=>setA('therapist_id',e.target.value)}>{therapistOptions(aForm.visit_type,appts.find(a=>a.id===aForm.id)?.therapist_id).map(x=><option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
        <TreatmentPicker key={aForm.patient_id} current={planFor(aForm.patient_id)?.diagnosis} value={{...aForm,treatment:aForm.service_type}} onChange={({treatment,...v})=>setAForm(p=>({...p,...v,service_type:treatment??p.service_type}))}/>
        <label className="pf-wide">Visit address<input required value={aForm.visit_address} onChange={e=>setA('visit_address',e.target.value)} placeholder="Where the visit will take place"/></label>
      </div>
      {aError&&<div className="admin-error"><AlertCircle size={16}/>{aError}</div>}
      {aAck&&<div className="pf-grid"><label className="pf-wide">Reason for booking at the same time<input required minLength={5} value={overlapReason} onChange={e=>setOverlapReason(e.target.value)} placeholder="e.g. both patients are in the same home"/></label></div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={closeAppt}>Cancel</button><button className="admin-primary" disabled={aBusy}>{aBusy?'Saving…':aAck?'Book anyway':'Save visit'}</button></div>
    </form></div>}

    {billingForm?.kind==='settings'&&<BillingSettings settings={clinic} onClose={closeBilling} onSaved={savedBilling}/>}
    {billingForm?.kind==='plan'&&<PlanForm {...billingForm} onClose={closeBilling} onSaved={savedBilling}/>}
    {billingForm?.kind==='charge'&&<ChargeForm {...billingForm} suggested={feeFor(billingForm.patient,clinic)} onClose={closeBilling} onSaved={savedBilling}/>}
    {stopping&&<StopTreatment role="owner" change={stopping} money={(l=>!l||l.charged===l.paid?'':l.charged>l.paid?`${money(l.charged-l.paid)} is still to be collected.`:`${money(l.paid-l.charged)} is paid in advance.`)(ledger.get(stopping.patient.id))} onClose={()=>setStopping(null)} onDone={async text=>{await loadData();setNotice(text)}}/>}
    {reasonFor&&<ReasonDialog kind={reasonFor.kind} subtitle={reasonSubtitle(reasonFor)} onClose={()=>setReasonFor(null)}
      onEdit={()=>{const visit=reasonFor.visit;setReasonFor(null);openAppt(null,visit)}}
      onSubmit={reason=>reasonFor.payment?markPayment(reasonFor.payment,reasonFor.kind,reason):changeStatus(reasonFor.visit,reasonFor.kind,reason)}/>}
    {cForm&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!cBusy)setCForm(null)}}><form className="pf-modal" onSubmit={saveComplete}>
      <button type="button" className="pf-close" onClick={()=>!cBusy&&setCForm(null)} aria-label="Close"><X size={18}/></button>
      <h2>Mark visit completed</h2>
      <p className="pf-sub">{patientById.get(cForm.appt.patient_id)?.full_name} · {fmtDay(cForm.appt.scheduled_start)}, {fmtClock(cForm.appt.scheduled_start)}</p>
      <div className="pf-grid">
        <label>Charge for this visit (₹)<input type="number" min="0" step="1" inputMode="numeric" value={cForm.charge} onChange={e=>setCForm(p=>({...p,charge:e.target.value}))} placeholder="Change if different from default"/></label>
        <label>Billing<select value={cForm.billing_status} onChange={e=>setCForm(p=>({...p,billing_status:e.target.value}))}>{billingChoices.map(k=><option key={k} value={k}>{billingLabels[k]}</option>)}</select></label>
      </div>
      {cError&&<div className="admin-error"><AlertCircle size={16}/>{cError}</div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={()=>!cBusy&&setCForm(null)}>Cancel</button><button className="admin-primary" disabled={cBusy}>{cBusy?'Saving…':'Mark completed'}</button></div>
    </form></div>}
    {assessing&&<AssessmentSheet role="owner" patientId={assessing.id} patientName={assessing.name} reason="This patient is not assessed yet. Do the assessment first, then the treatment." onClose={()=>setAssessing(null)} onChanged={loadData}/>}
    {treating&&prof&&<TreatmentSheet role="owner" patientId={prof.pt.id} patientName={prof.pt.full_name} onClose={()=>setTreating(false)} onSaved={async text=>{setTreating(false);await loadData();setNotice(text)}}/>}

    {payForm&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!payBusy)setPayForm(null)}}><form className="pf-modal" onSubmit={savePayment}>
      <button type="button" className="pf-close" onClick={()=>!payBusy&&setPayForm(null)} aria-label="Close"><X size={18}/></button>
      <h2>Record payment</h2><p className="pf-sub">Advance, part or full payment. The patient’s balance updates automatically.</p>
      <div className="pf-grid">
        <div className="pf-wide pf-search-field"><span>Patient</span><PatientSearchSelect patients={patients} value={payForm.patient_id} onChange={value=>setPayForm(p=>({...p,patient_id:value}))} placeholder="Search patient name or phone"/></div>
        <label>Amount (₹)<input required type="number" min="1" step="1" inputMode="numeric" value={payForm.amount} onChange={e=>setPayForm(p=>({...p,amount:e.target.value}))}/></label>
        <label>Method<select value={payForm.payment_method} onChange={e=>setPayForm(p=>({...p,payment_method:e.target.value}))}>{Object.entries(methodLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>Date received<input required type="date" value={payForm.date} onChange={e=>setPayForm(p=>({...p,date:e.target.value}))}/></label>
        <label>Reference (optional)<input value={payForm.transaction_reference} onChange={e=>setPayForm(p=>({...p,transaction_reference:e.target.value}))} placeholder="UPI / transaction ID"/></label>
        <label className="pf-wide">Note (optional)<input value={payForm.notes} onChange={e=>setPayForm(p=>({...p,notes:e.target.value}))} placeholder="e.g. advance for 5 sessions"/></label>
      </div>
      {payError&&<div className="admin-error"><AlertCircle size={16}/>{payError}</div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={()=>!payBusy&&setPayForm(null)}>Cancel</button><button className="admin-primary" disabled={payBusy}>{payBusy?'Saving…':'Save payment'}</button></div>
    </form></div>}
    {msg&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setMsg(null)}}><div className="pf-modal">
      <button type="button" className="pf-close" onClick={()=>setMsg(null)} aria-label="Close"><X size={18}/></button>
      <h2>WhatsApp message</h2><p className="pf-sub">To {msg.pt.full_name} · {msg.pt.phone}</p>
      <div className="pf-grid">
        <label>Message<select value={msg.kind} onChange={e=>setMsgField('kind',e.target.value)}>{Object.entries(waTemplates).filter(([k])=>k==='sessionDone'?msg.sessionNumber:k!=='firstVisit'||(msg.appointment&&!msg.sessionNumber)).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}</select></label>
        <label>Language<select value={msg.lang} onChange={e=>setMsgField('lang',e.target.value)}>{Object.entries(langLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="pf-wide">Text (you can edit it)<textarea rows={10} value={msg.text} onChange={e=>setMsgField('text',e.target.value)}/></label>
      </div>
      <p className="pf-sub">This opens WhatsApp with the text ready. You press Send. {agreementText(whatsappAgreed(patientById.get(msg.pt.id),cardByPatient.get(msg.pt.id)))}</p>
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={()=>setMsg(null)}>Close</button><a className="admin-primary pf-link" href={waLink(msg.pt.phone,msg.text)} target="_blank" rel="noreferrer">Open WhatsApp</a></div>
    </div></div>}
  </div>
}
