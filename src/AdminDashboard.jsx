import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildScheduledOccurrences, clinicPeriodRange, dateKeyInTimezone, reportDateRange, sumChargedSessions, zonedDateTimeToUtc } from './lib/preSaleReconciliation.js'
import { getTreatmentDayNumber, ordinalDay } from './lib/whatsappMessaging.js'
import { Activity, CalendarDays, ClipboardList, LogOut, RefreshCw, Search, Users, X, Menu, CheckCircle2, Clock3, AlertCircle, Plus, LayoutDashboard, Wallet, FileText, Printer, Download, MapPin, Phone, Navigation, Route, CarFront, Play, Check, MessageCircle } from 'lucide-react'
import { supabase } from './lib/supabase'
import { buildCancelledAppointmentCounts } from './lib/patientCalendar.js'
import ClinicalRecords from './ClinicalRecords'
import ClinicFinance from './ClinicFinance'
import ClinicCrmModules from './ClinicCrmModules'
import moveupLogo from './moveup-logo.png'
import './admin-patients.css'

const blankPatient = { full_name: '', phone: '', address: '', date_of_birth: '', referral_source: '', referral_source_other: '', referring_doctor: '', default_session_fee: '' }
const serviceOptions = ['Musculoskeletal physiotherapy', 'Post-operative rehabilitation', 'Neurological rehabilitation', 'Sports physiotherapy']
const durationOptions = [30, 45, 60, 90, 120]
const billingLabels = { unbilled: 'Not billed yet', billed: 'Charged', package_covered: 'Covered by package', waived: 'Waived (no charge)' }
const billingChoices = ['billed', 'waived']
const methodLabels = { cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank transfer', card: 'Card', other: 'Other' }
const periodOptions = { month: 'This month', last: 'Last month', year: 'This year', all: 'All time' }
const money = n => '₹' + Number(n || 0).toLocaleString('en-IN')
const titleCaseName = value => String(value || '').trim().replace(/\s+/g, ' ').replace(/\b\p{L}/gu, c => c.toLocaleUpperCase('en-IN'))
const normalizeIndianPhone = value => { let digits=String(value||'').replace(/\D/g,''); if(digits.startsWith('91')&&digits.length===12) digits=digits.slice(2); if(digits.startsWith('0')&&digits.length===11) digits=digits.slice(1); return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : '' }
const displayPhone = value => { const digits=String(value||'').replace(/\D/g,''); return digits.length===12&&digits.startsWith('91') ? `+91 ${digits.slice(2,7)} ${digits.slice(7)}` : value || '' }
const isCharged = st => st === 'unbilled' || st === 'billed'
const progressLabels = { scheduled: 'Scheduled', on_the_way: 'On the way', started: 'Started', done: 'Done' }
const mapsDestination = address => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address || '')}&travelmode=driving`
const mapsRoute = visits => { const addresses=visits.map(x=>String(x.visit_address||'').trim()).filter(Boolean); if(!addresses.length)return ''; const params=new URLSearchParams({api:'1',destination:addresses.at(-1),travelmode:'driving'}); if(addresses.length>1)params.set('waypoints',addresses.slice(0,-1).join('|')); return `https://www.google.com/maps/dir/?${params.toString()}` }

const todayStr = () => toDateInput(new Date())
const currentMonthValue = () => todayStr().slice(0, 7)
const monthEndInput = value => {
  const [year, month] = String(value || currentMonthValue()).split('-').map(Number)
  return toDateInput(new Date(year, month, 0))
}
const weekdayOptions = [
  { value: 1, short: 'Mon' }, { value: 2, short: 'Tue' }, { value: 3, short: 'Wed' },
  { value: 4, short: 'Thu' }, { value: 5, short: 'Fri' }, { value: 6, short: 'Sat' },
  { value: 0, short: 'Sun' }
]
const monthLabel = value => value ? new Date(`${value}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : ''

function WeekdayPicker({ value = [], onChange }) {
  const selected = new Set(value.map(Number))
  return <div className="weekday-picker" role="group" aria-label="Appointment weekdays">
    {weekdayOptions.map(day => <button key={day.value} type="button" aria-pressed={selected.has(day.value)}
      className={selected.has(day.value) ? 'weekday-chip selected' : 'weekday-chip'}
      onClick={() => onChange(selected.has(day.value)
        ? [...selected].filter(item => item !== day.value)
        : [...selected, day.value].sort((a,b)=>a-b))}>{day.short}</button>)}
  </div>
}

function WeekdaySummary({ weekdays }) {
  return weekdayOptions.filter(day => (weekdays || []).map(Number).includes(day.value)).map(day=>day.short).join(', ')
}

const statusLabels = { requested: 'Requested', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show', rescheduled: 'Rescheduled' }
const pad = n => String(n).padStart(2, '0')
const toDateInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const toTimeInput = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const fmtDay = v => new Date(v).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const fmtClock = v => new Date(v).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const isOpenStatus = st => st === 'requested' || st === 'confirmed'
const waTemplates = {
  confirmedVisit: { label: 'Visit confirmation',
    en: 'Hello {name}, your physiotherapy visit with MoveUp Physiotherapy is confirmed.\n\nDate: {date}\nTime: {time}\nPhysiotherapist: {therapist}\n\nWe look forward to seeing you. If you need any help or need to reschedule, please call us.\n\n– Team MoveUp Physiotherapy',
    hi: 'नमस्ते {name} जी, MoveUp Physiotherapy के साथ आपकी फिजियोथेरेपी विज़िट की पुष्टि हो गई है।\n\nतारीख: {date}\nसमय: {time}\nफिजियोथेरेपिस्ट: {therapist}\n\nहम आपसे मिलने के लिए उत्सुक हैं। किसी सहायता या समय बदलने के लिए कृपया हमें कॉल करें।\n\n– Team MoveUp Physiotherapy',
    gu: 'નમસ્તે {name}, MoveUp Physiotherapy સાથે તમારી ફિઝિયોથેરાપી મુલાકાતની પુષ્ટિ થઈ ગઈ છે.\n\nતારીખ: {date}\nસમય: {time}\nફિઝિયોથેરાપિસ્ટ: {therapist}\n\nતમને મળવા માટે અમે ઉત્સુક છીએ. કોઈ મદદ અથવા સમય બદલવા માટે કૃપા કરીને અમને કૉલ કરો.\n\n– Team MoveUp Physiotherapy' },
  treatmentDay: { label: 'Treatment-day check-in',
    en: 'Hello {name}, today is your {day} day with MoveUp Physiotherapy. We hope you are doing well. We are here for you. Kindly call us if you need any help.\n\n– Team MoveUp Physiotherapy',
    hi: 'नमस्ते {name} जी, MoveUp Physiotherapy के साथ आज आपका {day} दिन है। हमें उम्मीद है कि आप अच्छे होंगे। हम आपकी सहायता के लिए यहाँ हैं। किसी भी मदद के लिए कृपया हमें कॉल करें।\n\n– Team MoveUp Physiotherapy',
    gu: 'નમસ્તે {name}, MoveUp Physiotherapy સાથે આજે તમારો {day} દિવસ છે. આશા છે કે તમે સારા હશો. અમે તમારી મદદ માટે અહીં છીએ. કોઈપણ મદદ માટે કૃપા કરીને અમને કૉલ કરો.\n\n– Team MoveUp Physiotherapy' },
  firstVisit: { label: 'First day welcome',
    en: 'Hello {name}, thank you for choosing MoveUp Physiotherapy. We are delighted to welcome you for your first physiotherapy session. Your first day with us is scheduled for:\n\nDate: {date}\nTime: {time}\nPhysiotherapist: {therapist}\n\nPlease let us know if you need to make any changes. We look forward to supporting your recovery journey.\n\n– Team MoveUp Physiotherapy',
    hi: 'नमस्ते {name} जी, MoveUp Physiotherapy को चुनने के लिए धन्यवाद। हमें आपका स्वागत करते हुए खुशी हो रही है। आपका पहला फिजियोथेरेपी सेशन इस समय निर्धारित किया गया है:\n\nतारीख: {date}\nसमय: {time}\nफिजियोथेरेपिस्ट: {therapist}\n\nसमय में बदलाव की आवश्यकता हो तो कृपया हमें बताएं। हम आपकी रिकवरी की यात्रा में सहयोग करने के लिए तत्पर हैं।\n\n– Team MoveUp Physiotherapy',
    gu: 'નમસ્તે {name}, MoveUp Physiotherapy પસંદ કરવા બદલ આભાર. તમારા પ્રથમ ફિઝિયોથેરાપી સેશન માટે તમારું સ્વાગત કરતાં અમને આનંદ થાય છે. તમારી પહેલી મુલાકાત આ મુજબ નક્કી કરવામાં આવી છે:\n\nતારીખ: {date}\nસમય: {time}\nફિઝિયોથેરાપિસ્ટ: {therapist}\n\nસમયમાં ફેરફાર કરવો હોય તો કૃપા કરીને અમને જણાવશો. તમારી રિકવરીની સફરમાં સહાય કરવા અમને આનંદ થશે.\n\n– Team MoveUp Physiotherapy' },
  thanks: { label: 'Thank you after a visit',
    en: 'Hello {name}, thank you for choosing MoveUp Physiotherapy for your treatment. Your recovery matters to us. Please call us anytime for any health-related concern. 🙏',
    hi: 'नमस्ते {name} जी, आपके उपचार के लिए MoveUp Physiotherapy को चुनने के लिए धन्यवाद। आपकी रिकवरी हमारे लिए महत्वपूर्ण है। स्वास्थ्य से जुड़ी किसी भी समस्या के लिए आप कभी भी हमें कॉल कर सकते हैं। 🙏',
    gu: 'નમસ્તે {name}, તમારી સારવાર માટે MoveUp Physiotherapy ને પસંદ કરવા બદલ આભાર. તમારી રિકવરી અમારા માટે મહત્વની છે. સ્વાસ્થ્ય સંબંધિત કોઈપણ સમસ્યા માટે તમે ગમે ત્યારે અમને કૉલ કરી શકો છો. 🙏' },
  followup: { label: 'Follow-up check-in',
    en: 'Hello {name}, this is MoveUp Physiotherapy. How are you feeling after your recent session? Please tell us if you have any pain or questions. We are here to help.',
    hi: 'नमस्ते {name} जी, MoveUp Physiotherapy की ओर से। आपके पिछले सेशन के बाद आप कैसा महसूस कर रहे हैं? कोई दर्द या सवाल हो तो हमें ज़रूर बताएं। हम आपकी मदद के लिए यहाँ हैं।',
    gu: 'નમસ્તે {name}, MoveUp Physiotherapy તરફથી. તમારા છેલ્લા સેશન પછી તમને કેવું લાગે છે? કોઈ દુખાવો કે પ્રશ્ન હોય તો અમને જરૂર જણાવો. અમે મદદ માટે અહીં છીએ.' },
  birthday: { label: 'Birthday wishes',
    en: 'Happy Birthday, {name}! 🎂 Wishing you good health, strength and happiness this year. – Team MoveUp Physiotherapy',
    hi: 'जन्मदिन की हार्दिक शुभकामनाएँ, {name} जी! 🎂 आपको इस वर्ष अच्छा स्वास्थ्य, शक्ति और खुशियाँ मिलें। – टीम MoveUp Physiotherapy',
    gu: 'જન્મદિનની હાર્દિક શુભેચ્છાઓ, {name}! 🎂 આ વર્ષે તમને સારું સ્વાસ્થ્ય, શક્તિ અને ખુશીઓ મળે. – ટીમ MoveUp Physiotherapy' },
  festival: { label: 'Festival wishes',
    en: 'Dear {name}, wishing you and your family a joyful festival filled with good health and happiness. – Team MoveUp Physiotherapy',
    hi: 'प्रिय {name} जी, आपको और आपके परिवार को त्योहार की हार्दिक शुभकामनाएँ। आप सदा स्वस्थ और खुश रहें। – टीम MoveUp Physiotherapy',
    gu: 'પ્રિય {name}, તમને અને તમારા પરિવારને તહેવારની હાર્દિક શુભેચ્છાઓ. તમે હંમેશાં સ્વસ્થ અને ખુશ રહો. – ટીમ MoveUp Physiotherapy' }
}
const langLabels = { en: 'English', hi: 'हिन्दी', gu: 'ગુજરાતી' }
const waText = (kind, lang, name, appointment = null, therapistName = '', context = {}) => {
  const locale = { en: 'en-IN', hi: 'hi-IN', gu: 'gu-IN' }[lang] || 'en-IN'
  const scheduledAt = appointment?.scheduled_start ? new Date(appointment.scheduled_start) : null
  const fallback = {
    en: { date: 'to be confirmed', time: 'to be confirmed', therapist: 'your assigned physiotherapist' },
    hi: { date: 'निर्धारित होना बाकी है', time: 'निर्धारित होना बाकी है', therapist: 'आपके निर्धारित फिजियोथेरेपिस्ट' },
    gu: { date: 'હજુ નક્કી કરવાનું બાકી છે', time: 'હજુ નક્કી કરવાનું બાકી છે', therapist: 'તમારા નિર્ધારિત ફિઝિયોથેરાપિસ્ટ' }
  }[lang] || { date: 'to be confirmed', time: 'to be confirmed', therapist: 'your assigned physiotherapist' }
  const values = {
    name: name || 'there',
    date: scheduledAt ? scheduledAt.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : fallback.date,
    time: scheduledAt ? scheduledAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : fallback.time,
    therapist: therapistName || fallback.therapist,
    day: ordinalDay(context.treatmentDay || 1)
  }
  return waTemplates[kind][lang].replace(/\{(name|date|time|therapist|day)\}/g, (_, key) => values[key])
}
const waLink = (phone, text) => { let d = String(phone || '').replace(/\D/g, ''); if (d.startsWith('0')) d = d.slice(1); if (d.length === 10) d = '91' + d; return `https://wa.me/${d}?text=${encodeURIComponent(text)}` }
const STAGE_DAYS = 21
const stageLabels = { new: 'Awaiting first visit', scheduled: 'First visit scheduled', active: 'In treatment', inactive: 'No visit in 3 weeks' }
const stageOrder = ['new', 'scheduled', 'active', 'inactive']
const reqLabels = { pending: 'New', contacted: 'Contacted', confirmed: 'Registered', cancelled: 'Dismissed' }
const referralOptions = ['Doctor', 'Friend or family', 'Google / online', 'Social media', 'Walk-in', 'Other']

const dateLabel = value => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'

const normalizeSearchText = value => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('en-IN')
  .trim()

const matchesSearch = (query, ...values) => {
  const tokens = normalizeSearchText(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const content = normalizeSearchText(values.filter(value => value !== null && value !== undefined).join(' '))
  return tokens.every(token => content.includes(token))
}

function PatientSearchSelect({ patients, value, onChange, disabled = false, placeholder = 'Search patient name or phone' }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const selected = patients.find(patient => patient.id === value)
  const options = patients
    .filter(patient => matchesSearch(query, patient.full_name, patient.phone, patient.address))
    .slice(0, 40)

  function choose(patient) {
    onChange(patient.id)
    setQuery('')
    setOpen(false)
  }

  return (
    <div
      className="patient-picker"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false)
          setQuery('')
        }
      }}
    >
      <div className="patient-picker-control">
        <Search size={17} aria-hidden="true" />
        <input
          type="text"
          value={open ? query : (selected ? `${selected.full_name}${selected.phone ? ` · ${selected.phone}` : ''}` : query)}
          onFocus={() => { if (!disabled) { setQuery(''); setOpen(true) } }}
          onChange={event => {
            setQuery(event.target.value)
            setOpen(true)
            if (value) onChange('')
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') { setOpen(false); setQuery('') }
            if (event.key === 'Enter' && open && options[0]) {
              event.preventDefault()
              choose(options[0])
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          aria-label="Search patient"
          aria-expanded={open}
          aria-autocomplete="list"
          disabled={disabled}
        />
        {value && !disabled && (
          <button
            type="button"
            className="patient-picker-clear"
            aria-label="Clear selected patient"
            onClick={() => { onChange(''); setQuery(''); setOpen(true) }}
          ><X size={16}/></button>
        )}
      </div>
      {open && !disabled && (
        <div className="patient-picker-results" role="listbox">
          {options.length ? options.map(patient => (
            <button
              type="button"
              role="option"
              aria-selected={patient.id === value}
              className="patient-picker-option"
              key={patient.id}
              onMouseDown={event => event.preventDefault()}
              onClick={() => choose(patient)}
            >
              <strong>{patient.full_name}</strong>
              <small>{patient.phone}{patient.address ? ` · ${patient.address}` : ''}</small>
            </button>
          )) : (
            <div className="patient-picker-empty">No matching patient found.</div>
          )}
          {options.length === 40 && <div className="patient-picker-hint">Showing the first 40 matches. Refine your search to narrow the list.</div>}
        </div>
      )}
    </div>
  )
}

export default function AdminDashboard() {
  const [session, setSession] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [resetMode, setResetMode] = useState(false)
  const [resetMessage, setResetMessage] = useState('')
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [recoveryError, setRecoveryError] = useState('')
  const [adminVerified, setAdminVerified] = useState(false)
  const [greetingName, setGreetingName] = useState('')
  const [currentRole, setCurrentRole] = useState('')
  const [userCapabilities, setUserCapabilities] = useState({})
  const [userCapabilitiesLoaded, setUserCapabilitiesLoaded] = useState(false)
  const [dataBusy, setDataBusy] = useState(false)
  const [requests, setRequests] = useState([])
  const [patients, setPatients] = useState([])
  const [visitSchedules, setVisitSchedules] = useState([])
  const [scheduleMonth, setScheduleMonth] = useState(currentMonthValue())
  const [monthlyForm, setMonthlyForm] = useState(null)
  const [monthlyBusy, setMonthlyBusy] = useState(false)
  const [monthlyError, setMonthlyError] = useState('')
  const [activeTab, setActiveTab] = useState('dashboard')
  const [todayTherapistId, setTodayTherapistId] = useState('')
  const [installPrompt, setInstallPrompt] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')
  const [undoStatus, setUndoStatus] = useState(null)
  const undoTimerRef = useRef(null)
  const [pForm, setPForm] = useState(null)
  const [pBusy, setPBusy] = useState(false)
  const [pError, setPError] = useState('')
  const [fromRequest, setFromRequest] = useState(null)
  const [dupAck, setDupAck] = useState(false)
  const [appts, setAppts] = useState([])
  const [sessions, setSessions] = useState([])
  const [packages, setPackages] = useState([])
  const [leaveDays, setLeaveDays] = useState([])
  const [calendarMonth, setCalendarMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [staff, setStaff] = useState([])
  const [apptFilter, setApptFilter] = useState('all')
  const [apptRange, setApptRange] = useState('all')
  const [aForm, setAForm] = useState(null)
  const [aBusy, setABusy] = useState(false)
  const [aError, setAError] = useState('')
  const [aAck, setAAck] = useState(false)
  const [cForm, setCForm] = useState(null)
  const [cBusy, setCBusy] = useState(false)
  const [cError, setCError] = useState('')
  const [payments, setPayments] = useState([])
  const [auditRows, setAuditRows] = useState([])
  const [clinicSettings, setClinicSettings] = useState(null)
  const [workspaceId, setWorkspaceId] = useState('')
  const [settingsForm, setSettingsForm] = useState(null)
  const [settingsBusy, setSettingsBusy] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  const [msg, setMsg] = useState(null)
  const [reqFilter, setReqFilter] = useState('open')
  const [profileId, setProfileId] = useState(null)
  const [stageFilter, setStageFilter] = useState('all')
  const [payView, setPayView] = useState('balances')
  const [dailyDate, setDailyDate] = useState(todayStr())
  const [payForm, setPayForm] = useState(null)
  const [payBusy, setPayBusy] = useState(false)
  const [payError, setPayError] = useState('')
  const [dashPeriod, setDashPeriod] = useState('month')
  const [rFrom, setRFrom] = useState(`${currentMonthValue()}-01`)
  const [rTo, setRTo] = useState(todayStr())
  const [rPatient, setRPatient] = useState('')
  const [rDoctor, setRDoctor] = useState('')

  const canAccess = capability => currentRole === 'admin' || userCapabilities[capability] === true
  const canViewReports = currentRole === 'admin' || (userCapabilities.view_reports === true && ['manage_patients','manage_appointments','manage_clinical','manage_billing'].every(capability => userCapabilities[capability] === true))

  useEffect(() => () => { if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current) }, [])

  useEffect(() => {
    const captureInstall = event => { event.preventDefault(); setInstallPrompt(event) }
    const installed = () => setInstallPrompt(null)
    window.addEventListener('beforeinstallprompt', captureInstall)
    window.addEventListener('appinstalled', installed)
    return () => {
      window.removeEventListener('beforeinstallprompt', captureInstall)
      window.removeEventListener('appinstalled', installed)
    }
  }, [])

  async function installMoveUp() {
    if (!installPrompt) return
    await installPrompt.prompt()
    const choice = await installPrompt.userChoice
    if (choice?.outcome === 'accepted') setInstallPrompt(null)
  }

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

  useEffect(() => {
    let alive = true
    supabase?.auth.getSession().then(({ data }) => {
      if (alive) { setSession(data.session); setAuthReady(true) }
    }).catch(() => { if (alive) setAuthReady(true) })
    const { data: listener } = supabase?.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true)
        setRecoveryError('')
      }
      setSession(next); setAdminVerified(false); setCurrentRole('')
    }) || { data: { subscription: null } }
    return () => { alive = false; listener?.subscription?.unsubscribe() }
  }, [])

  async function saveClinicSettings(e) {
    e.preventDefault()
    if (!workspaceId) { setSettingsError('Workspace could not be identified. Sign out and sign in again.'); return }
    const f = settingsForm || {}
    if (!String(f.clinic_name || '').trim()) { setSettingsError('Enter the clinic name.'); return }
    const fee = Number(f.default_session_fee || 0), buffer = Number(f.travel_buffer_minutes ?? 30), slot = Number(f.slot_length_minutes || 60)
    if (![fee,buffer,slot].every(Number.isFinite) || fee < 0 || buffer < 0 || buffer > 240 || slot < 10 || slot > 240) { setSettingsError('Check the fee, travel buffer (0–240 min), and slot length (10–240 min).'); return }
    setSettingsBusy(true); setSettingsError('')
    const payload = { workspace_id:workspaceId, clinic_name:String(f.clinic_name).trim(), logo_url:String(f.logo_url||'').trim()||null, primary_colour:f.primary_colour||'#173f38', address:String(f.address||'').trim()||null, phone:String(f.phone||'').trim()||null, registration_number:String(f.registration_number||'').trim()||null, currency_code:f.currency_code||'INR', timezone:f.timezone||'Asia/Kolkata', slot_length_minutes:slot, default_session_fee:fee, travel_buffer_minutes:buffer, working_hours:f.working_hours||{} }
    try { const {data,error}=await supabase.from('clinic_settings').upsert(payload,{onConflict:'workspace_id'}).select('*').single(); if(error) throw error; setClinicSettings(data); setSettingsForm(data); setNotice('✓ Clinic settings saved.') }
    catch(error) { setSettingsError(error.message||'Could not save clinic settings.') }
    finally { setSettingsBusy(false) }
  }

  const loadData = useCallback(async () => {
    if (!supabase || !session) return
    setDataBusy(true); setNotice('')
    try {
      const allowed = permission => currentRole === 'admin' || userCapabilities[permission] === true
      const empty = () => Promise.resolve({ data: [], error: null })
      const canPatients = allowed('manage_patients')
      const canAppointments = allowed('manage_appointments')
      const canClinical = allowed('manage_clinical')
      const canBilling = allowed('manage_billing')
      const canStaffList = currentRole === 'admin' || canAppointments || allowed('manage_exercises') || canClinical
      const [bk, pt, ap, se, st, pm, ld, vs, cs, au, pk] = await Promise.all([
        canPatients ? supabase.from('booking_requests').select('*').order('created_at', { ascending: false }).limit(200) : empty(),
        canPatients ? supabase.from('patients').select('*').order('created_at', { ascending: false }).limit(500) : empty(),
        canAppointments ? supabase.from('appointments').select('*').order('scheduled_start', { ascending: true }).limit(1000) : empty(),
        canClinical ? supabase.from('session_records').select('id, appointment_id, patient_id, therapist_id, session_date, session_charge, billing_status').limit(3000) : empty(),
        canStaffList ? supabase.from('profiles').select('id, full_name, role').in('role', ['admin', 'physiotherapist']).eq('is_active', true) : empty(),
        canBilling ? supabase.from('payments').select('*').order('payment_date', { ascending: false }).limit(3000) : empty(),
        canAppointments ? supabase.from('patient_leave_days').select('id, patient_id, leave_date, note, created_by, created_at').order('leave_date', { ascending: true }).limit(5000) : empty(),
        canAppointments ? supabase.from('patient_visit_schedules').select('*').eq('is_active', true).order('created_at', { ascending: true }).limit(1000) : empty(),
        supabase.from('clinic_settings').select('*').maybeSingle(),
        currentRole === 'admin' ? supabase.from('workspace_audit_log').select('*').order('created_at', { ascending: false }).limit(100) : empty(),
        canBilling ? supabase.from('patient_packages').select('id,patient_id,package_name,package_price,purchased_at,status,workspace_id').limit(3000) : empty()
      ])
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
      if (pk.error) { setPackages([]); problems.push('packages (' + pk.error.message + ')') } else setPackages(pk.data || [])
      if (!cs.error) setClinicSettings(cs.data || null)
      if (!au.error) setAuditRows(au.data || [])
      if (problems.length) setNotice(`Some data could not load: ${problems.join('; ')}`)
    } catch (error) {
      setNotice(error.message || 'Could not load dashboard data.')
    } finally { setDataBusy(false) }
  }, [session, currentRole, userCapabilities])

  useEffect(() => {
    if (!session || !supabase) return
    let alive = true
    supabase.from('profiles').select('role, full_name, greeting_name, is_active, workspace_id').eq('id', session.user.id).maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return
        if (error) { setGreetingName(''); setAuthError(error.message); setAdminVerified(false); return }
        if (data?.is_active === true && ['admin', 'physiotherapist'].includes(data.role)) {
          setGreetingName(data.greeting_name || data.full_name || 'MoveUp Team')
          setWorkspaceId(data.workspace_id || '')
          setCurrentRole(data.role)
          if (data.role === 'physiotherapist') setActiveTab('today')
          setAdminVerified(true)
          setAuthError('')
        } else {
          setGreetingName('')
          setCurrentRole('')
          setAdminVerified(false)
          setAuthError('This account does not have active MoveUp staff access. Contact the system owner.')
        }
      })
    return () => { alive = false }
  }, [session])

  useEffect(() => {
    if (!session || !workspaceId || !adminVerified) {
      setUserCapabilities({})
      setUserCapabilitiesLoaded(false)
      return
    }
    if (currentRole === 'admin') {
      setUserCapabilities({})
      setUserCapabilitiesLoaded(true)
      return
    }
    let alive = true
    setUserCapabilitiesLoaded(false)
    supabase.from('staff_permissions').select('permissions').eq('workspace_id', workspaceId).eq('user_id', session.user.id).maybeSingle()
      .then(({ data, error }) => {
        if (alive) {
          setUserCapabilities(!error && data?.permissions ? data.permissions : {})
          setUserCapabilitiesLoaded(true)
        }
      })
      .catch(() => {
        if (alive) {
          setUserCapabilities({})
          setUserCapabilitiesLoaded(true)
        }
      })
    return () => { alive = false }
  }, [session, workspaceId, adminVerified, currentRole])

  useEffect(() => {
    if (!adminVerified || (currentRole !== 'admin' && !userCapabilitiesLoaded)) return
    if (activeTab === 'today' && !canAccess('manage_appointments')) setActiveTab('dashboard')
    else if (activeTab === 'appointments' && !canAccess('manage_appointments')) setActiveTab('dashboard')
    else if (['requests','patients'].includes(activeTab) && !canAccess('manage_patients')) setActiveTab('dashboard')
    else if (['payments','finance'].includes(activeTab) && !canAccess('manage_billing') && currentRole !== 'admin') setActiveTab('dashboard')
    else if (activeTab === 'reports' && !canViewReports) setActiveTab('dashboard')
  }, [activeTab, adminVerified, userCapabilities, userCapabilitiesLoaded, currentRole])

  useEffect(() => { if (adminVerified) loadData() }, [adminVerified, loadData])

  async function signIn(e) {
    e.preventDefault(); setAuthBusy(true); setAuthError('')
    try {
      if (!supabase) throw new Error('Supabase is not configured for this website.')
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw error
      setSession(data.session)
    } catch (error) { setAuthError(error.message || 'Unable to sign in.') }
    finally { setAuthBusy(false) }
  }

  async function sendPasswordReset(e) {
    e.preventDefault(); setAuthBusy(true); setAuthError(''); setResetMessage('')
    try {
      if (!supabase) throw new Error('Supabase is not configured for this website.')
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/#admin`
      })
      if (error) throw error
      setResetMessage('If this email has an account, a password reset link has been sent. Check your inbox and spam folder.')
    } catch (error) {
      setAuthError(error.message || 'Could not send the password reset email.')
    } finally { setAuthBusy(false) }
  }

  async function saveNewPassword(e) {
    e.preventDefault(); setRecoveryError('')
    if (newPassword.length < 8) { setRecoveryError('Use a password with at least 8 characters.'); return }
    if (newPassword !== confirmPassword) { setRecoveryError('The passwords do not match.'); return }
    setAuthBusy(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      if (error) throw error
      await supabase.auth.signOut()
      setSession(null); setRecoveryMode(false); setResetMode(false)
      setPassword(''); setNewPassword(''); setConfirmPassword('')
      setAuthError('Password updated. Sign in with your new password.')
    } catch (error) {
      setRecoveryError(error.message || 'Could not update the password.')
    } finally { setAuthBusy(false) }
  }

  async function signOut() {
    await supabase?.auth.signOut()
    setSession(null); setAdminVerified(false); setCurrentRole(''); setGreetingName(''); setRequests([]); setPatients([]); setAppts([]); setSessions([]); setLeaveDays([]); setPayments([])
  }

  async function updateStatus(row, status) {
    setNotice('')
    const { error } = await supabase.from('booking_requests').update({ status }).eq('id', row.id)
    if (error) { setNotice(`Could not update request: ${error.message}`); return }
    setRequests(current => current.map(item => item.id === row.id ? { ...item, status } : item))
  }


  function openForm(row) {
    setPForm({
      ...blankPatient,
      ...(row ? { full_name: row.patient_name || '', phone: row.phone || '', address: row.area || '' } : {}),
      scheduleEnabled:false, scheduleWeekdays:[], scheduleTime:'',
      scheduleDuration:'60', scheduleTherapistId:session?.user?.id||'',
      scheduleServiceType:serviceOptions[0], scheduleStartDate:todayStr()
    })
    setFromRequest(row || null); setPError(''); setDupAck(false)
  }
  function openEdit(pt) {
    setPForm({ id: pt.id, full_name: pt.full_name || '', phone: pt.phone || '', address: pt.address || '', date_of_birth: pt.date_of_birth || '', referral_source: pt.referral_source || '', referral_source_other: pt.referral_source_other || '', referring_doctor: pt.referring_doctor || '', default_session_fee: pt.default_session_fee ?? '' })
    setFromRequest(null); setPError(''); setDupAck(false)
  }
  function openMsg(pt, kind = 'thanks', appointment = null, context = {}) {
    const therapistName = appointment?.therapist_id ? (staffById.get(appointment.therapist_id)?.full_name || '') : ''
    setMsg({ pt, kind, lang: 'en', appointment, therapistName, context, text: waText(kind, 'en', pt.full_name, appointment, therapistName, context) })
  }
  function setMsgField(key, value) {
    setMsg(m => {
      const n = { ...m, [key]: value }
      if (key !== 'text') n.text = waText(n.kind, n.lang, m.pt.full_name, m.appointment, m.therapistName, m.context)
      return n
    })
  }
  function closeForm() { if (!pBusy) setPForm(null) }
  function setF(key, value) { setPForm(p => ({ ...p, [key]: value })); setDupAck(false) }

  async function generateScheduleAppointments(schedule, month) {
    if (!schedule?.id) throw new Error('Save the patient’s monthly schedule first.')
    if (!month || month < currentMonthValue()) throw new Error('Choose the current month or a future month.')
    const timeZone = clinicSettings?.timezone || 'Asia/Kolkata'
    const monthStart = zonedDateTimeToUtc(`${month}-01`, '00:00', timeZone)
    const [year,monthNumber] = month.split('-').map(Number)
    const nextMonthDate = new Date(Date.UTC(year,monthNumber,1))
    const nextMonthKey = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth()+1).padStart(2,'0')}-01`
    const nextMonthStart = zonedDateTimeToUtc(nextMonthKey, '00:00', timeZone)
    const {data:existing,error:existingError}=await supabase.from('appointments')
      .select('scheduled_start,status').eq('patient_id',schedule.patient_id)
      .gte('scheduled_start',monthStart.toISOString()).lt('scheduled_start',nextMonthStart.toISOString())
    if(existingError) throw existingError
    const leaveRows=leaveDays.filter(row=>row.patient_id===schedule.patient_id&&String(row.leave_date).slice(0,7)===month)
    const rows=buildScheduledOccurrences(schedule,month,existing||[],leaveRows,{timeZone})
    if(!rows.length) return {created:0,matched:0}
    let created=0
    const conflicts=[]
    for(const row of rows){
      const {data,error}=await supabase.from('appointments').insert(row).select('id').single()
      if(error){
        if(error.code==='23P01'||String(error.message||'').includes('THERAPIST_TIME_CONFLICT')){
          conflicts.push({date:String(row.scheduled_start).slice(0,10),time:new Date(row.scheduled_start).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})})
          continue
        }
        if(error.code==='23505') continue
        throw error
      }
      if(data?.id) created++
    }
    return {created,matched:rows.length,conflicts}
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
    const conflicts=[]

    for(const appointment of linked||[]) {
      const oldStart=new Date(appointment.scheduled_start)
      const start=zonedDateTimeToUtc(dateKeyInTimezone(oldStart,clinicSettings?.timezone||'Asia/Kolkata'),String(schedule.visit_time||'').slice(0,5),clinicSettings?.timezone||'Asia/Kolkata')
      if(start.getTime()<=now) {
        skippedPastToday++
        continue
      }
      const end=new Date(start.getTime()+Number(schedule.duration_minutes||60)*60000)
      const {error:updateError}=await supabase.from('appointments')
        .update({scheduled_start:start.toISOString(),scheduled_end:end.toISOString()})
        .eq('id',appointment.id)
        .eq('visit_schedule_id',schedule.id)
      if(updateError){
        if(updateError.code==='23P01'||String(updateError.message||'').includes('THERAPIST_TIME_CONFLICT')){
          conflicts.push({appointment_id:appointment.id,date:toDateInput(start)})
          continue
        }
        throw updateError
      }
      updated++
    }
    return {updated,skippedPastToday,conflicts}
  }

  async function saveMonthlySchedule(values, month) {
    const weekdays=[...new Set((values.weekdays||[]).map(Number))].sort((a,b)=>a-b)
    if(!values.patient_id) throw new Error('Choose a patient.')
    if(!weekdays.length) throw new Error('Choose at least one weekday.')
    if(!values.starts_on) throw new Error('Choose a schedule start date.')
    if(!values.visit_time||!values.service_type||!values.therapist_id) throw new Error('Complete the time, therapist and service.')
    if(!values.visit_address?.trim()) throw new Error('Enter the visit address.')
    const payload={
      patient_id:values.patient_id, weekdays, visit_time:values.visit_time,
      duration_minutes:Number(values.duration_minutes||60), therapist_id:values.therapist_id,
      service_type:values.service_type, visit_address:values.visit_address.trim(),
      starts_on:values.starts_on, is_active:true, created_by:session.user.id
    }
    const {data:schedule,error}=await supabase.from('patient_visit_schedules')
      .upsert(payload,{onConflict:'patient_id'}).select('*').single()
    if(error) throw error
    const timeSync = await syncFutureScheduledAppointmentTimes(schedule)
    const generated = await generateScheduleAppointments(schedule,month)
    return { ...generated, updated: timeSync.updated, skippedPastToday: timeSync.skippedPastToday, conflicts:[...(generated.conflicts||[]),...(timeSync.conflicts||[])] }
  }

  async function generateForAllScheduledPatients() {
    if(monthlyBusy) return
    if(!visitSchedules.length) {
      setNotice('Set up a monthly schedule for each existing patient once. Then this action can generate appointments for everyone.')
      return
    }
    setMonthlyBusy(true); setNotice('')
    let created=0, completed=0, conflictCount=0
    const failed=[]
    try {
      for(const schedule of visitSchedules) {
        try {
          const result=await generateScheduleAppointments(schedule,scheduleMonth)
          created+=result.created; conflictCount+=(result.conflicts||[]).length; completed++
        } catch(error) {
          failed.push(`${patientById.get(schedule.patient_id)?.full_name||'A patient'}: ${error.message}`)
        }
      }
      await loadData()
      setNotice(failed.length
        ? `Generated ${created} appointment(s) for ${completed} schedule(s). Some schedules need attention: ${failed.join('; ')}`
        : `✓ Generated ${created} new appointment(s) for ${completed} patient schedule(s) in ${monthLabel(scheduleMonth)}. ${conflictCount} time conflict(s) were skipped; existing visits and leave days were also skipped.`)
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
      service_type:saved?.service_type||serviceOptions[0],
      visit_address:saved?.visit_address||patient?.address||'',
      starts_on:saved?.starts_on||(createdDate>todayStr()?createdDate:todayStr()),
      month:scheduleMonth
    })
  }

  async function submitMonthlySchedule(e) {
    e.preventDefault(); setMonthlyError('')
    const form=monthlyForm
    if(!form.patient_id) {setMonthlyError('Choose a patient.');return}
    const monthlyPatient = patientById.get(form.patient_id)?.full_name || 'this patient'
    if (!window.confirm(`Confirm this monthly schedule?\n\nPatient: ${monthlyPatient}\nTime: ${form.visit_time}\nDuration: ${form.duration_minutes} minutes\nMonth: ${form.month}\n\nMoveUp will create or update appointments for this schedule.\n\nAre these details correct?`)) return
    if(form.month<currentMonthValue()) {setMonthlyError('Choose the current month or a future month.');return}
    setMonthlyBusy(true)
    try {
      const result=await saveMonthlySchedule({
        patient_id:form.patient_id,weekdays:form.weekdays,visit_time:form.visit_time,
        duration_minutes:Number(form.duration_minutes),therapist_id:form.therapist_id,
        service_type:form.service_type,visit_address:form.visit_address,starts_on:form.starts_on
      },form.month)
      setScheduleMonth(form.month); setMonthlyForm(null)
      await loadData()
      setNotice(`✓ Monthly schedule saved. ${result.updated} future appointment time(s) updated and ${result.created} new appointment(s) created for ${patients.find(item=>item.id===form.patient_id)?.full_name||'the patient'} in ${monthLabel(form.month)}. Existing visits and leave days were skipped.${result.skippedPastToday ? ` ${result.skippedPastToday} appointment(s) today were left unchanged because the new time had already passed.` : ''}`)
    } catch(error) {setMonthlyError(error.message||'Could not save the monthly schedule.')}
    finally {setMonthlyBusy(false)}
  }

  async function savePatient(e) {
    e.preventDefault(); setPError('')
    const f=pForm, name=titleCaseName(f.full_name), phone=normalizeIndianPhone(f.phone)
    if(!phone){setPError('Enter a valid 10-digit Indian mobile number. It will be saved in +91 format.');return}
    if(name.length<2){setPError('Enter the patient’s full name.');return}
    if(!f.address.trim()){setPError('Enter the home visit address.');return}
    if(!f.referral_source){setPError('Choose how they found MoveUp.');return}
    if(f.referral_source==='Doctor'&&!f.referring_doctor.trim()){setPError('Enter the referring doctor’s name.');return}
    if(f.default_session_fee===''){setPError('Enter the default session fee.');return}
    const fee=Number(f.default_session_fee)
    if(!Number.isFinite(fee)||fee<0){setPError('Session fee must be a number, 0 or more.');return}
    if(f.referral_source==='Other'&&!f.referral_source_other.trim()){setPError('Describe the referral source for “Other”.');return}
    if(f.scheduleEnabled&&(!f.scheduleWeekdays?.length||!f.scheduleStartDate||!f.scheduleTime||!f.scheduleTherapistId||!f.scheduleServiceType)){
      setPError('Complete the monthly schedule and choose at least one weekday.');return
    }
    const digits=phone.replace(/\D/g,'')
    const dup=patients.find(p=>p.id!==f.id&&(p.phone||'').replace(/\D/g,'')===digits)
    if(dup&&!dupAck){setPError(`A patient with this phone already exists: ${dup.full_name}. Press Save patient again to add anyway (for example, family sharing a number).`);setDupAck(true);return}
    setPBusy(true)
    try{
      const row={
        full_name:name,phone,address:f.address.trim()||null,date_of_birth:f.date_of_birth||null,
        referral_source:f.referral_source||null,
        referral_source_other:f.referral_source==='Other'?f.referral_source_other.trim():null,
        referring_doctor:f.referring_doctor.trim()||null,default_session_fee:fee
      }
      let patientId=f.id||null
      if(patientId){
        const {error}=await supabase.from('patients').update({...row,updated_at:new Date().toISOString()}).eq('id',patientId)
        if(error) throw error
      }else{
        const {data,error}=await supabase.from('patients').insert({...row,created_by:session.user.id}).select('id').single()
        if(error) throw error
        patientId=data.id
        setPForm(current=>current?{...current,id:patientId}:current)
      }
      let scheduleResult=null
      if(f.scheduleEnabled){
        try{
          scheduleResult=await saveMonthlySchedule({
            patient_id:patientId,weekdays:f.scheduleWeekdays,visit_time:f.scheduleTime,
            duration_minutes:Number(f.scheduleDuration),therapist_id:f.scheduleTherapistId,
            service_type:f.scheduleServiceType,visit_address:f.address.trim(),starts_on:f.scheduleStartDate
          },currentMonthValue())
        }catch(scheduleError){
          setPError(`Patient saved, but the monthly schedule was not completed: ${scheduleError.message||'Please try again.'} Your patient record has been kept; press Save patient again to retry.`)
          return
        }
      }
      if(fromRequest){
        const {error}=await supabase.from('booking_requests').update({status:'confirmed'}).eq('id',fromRequest.id)
        if(error) throw error
      }
      setPForm(null);setActiveTab('patients');setStageFilter(f.id?'all':'new');setSearch('')
      await loadData()
      setNotice(scheduleResult
        ? `✓ Patient “${name}” saved. ${scheduleResult.created} appointment(s) added through the end of this month. ${scheduleResult.conflicts?.length||0} conflict(s) skipped.`
        : `✓ Patient “${name}” saved.`)
    }catch(error){setPError(error.message||'Could not save the patient.')}
    finally{setPBusy(false)}
  }

  const filteredRequests = useMemo(() => requests.filter(row => matchesSearch(search, row.patient_name, row.phone, row.area, row.service, row.status)), [requests, search])
  const pendingCount = requests.filter(r => (r.status || '').toLowerCase() === 'pending').length
  const patientById = useMemo(() => new Map(patients.map(x => [x.id, x])), [patients])
  const staffById = useMemo(() => new Map(staff.map(x => [x.id, x])), [staff])
  const visitScheduleByPatient = useMemo(() => new Map(visitSchedules.map(x=>[x.patient_id,x])), [visitSchedules])
  const sessionByAppt = useMemo(() => new Map(sessions.map(x => [x.appointment_id, x])), [sessions])
  const sessionCount = useMemo(() => { const m = new Map(); sessions.forEach(x => m.set(x.patient_id, (m.get(x.patient_id) || 0) + 1)); return m }, [sessions])
  const reqRows = useMemo(() => filteredRequests.filter(r => reqFilter === 'all' || (reqFilter === 'open' && (r.status === 'pending' || r.status === 'contacted')) || (reqFilter === 'registered' && r.status === 'confirmed') || (reqFilter === 'dismissed' && r.status === 'cancelled')), [filteredRequests, reqFilter])
  const birthdaysToday = useMemo(() => patients.filter(x => x.date_of_birth && String(x.date_of_birth).slice(5) === todayStr().slice(5)), [patients])
  const openAppts = appts.filter(a => isOpenStatus(a.status)).length
  const todayOpenAppts = appts.filter(a => isOpenStatus(a.status) && dateKeyInTimezone(a.scheduled_start, clinicSettings?.timezone || 'Asia/Kolkata') === dateKeyInTimezone(new Date(), clinicSettings?.timezone || 'Asia/Kolkata')).length
  const activeMonthlySchedules = visitSchedules.length
  const teamOptions = staff.length ? staff : (session ? [{ id: session.user.id, full_name: 'Me' }] : [])
  const todayVisits = useMemo(() => {
    const tz = clinicSettings?.timezone || 'Asia/Kolkata'
    const key = dateKeyInTimezone(new Date(), tz)
    return appts.filter(a => isOpenStatus(a.status)
      && dateKeyInTimezone(a.scheduled_start, tz) === key
      && (currentRole !== 'physiotherapist' || a.therapist_id === session?.user?.id)
      && (currentRole !== 'admin' || !todayTherapistId || a.therapist_id === todayTherapistId))
      .sort((a,b) => new Date(a.scheduled_start)-new Date(b.scheduled_start))
  }, [appts,clinicSettings?.timezone,currentRole,session?.user?.id,todayTherapistId])

  const filteredAppts = useMemo(() => {
    const q = search.toLowerCase()
    const now = new Date()
    const startToday = new Date(now.getFullYear(),now.getMonth(),now.getDate())
    const endToday = new Date(startToday.getTime()+86400000)
    const endWeek = new Date(startToday.getTime()+7*86400000)
    const list = appts.filter(a => apptFilter === 'all' || (apptFilter === 'open' && isOpenStatus(a.status)) || (apptFilter === 'completed' && a.status === 'completed') || (apptFilter === 'closed' && (a.status === 'cancelled' || a.status === 'no_show')))
      .filter(a => apptRange === 'all' || (apptRange === 'today' && new Date(a.scheduled_start)>=startToday && new Date(a.scheduled_start)<endToday) || (apptRange === 'week' && new Date(a.scheduled_start)>=startToday && new Date(a.scheduled_start)<endWeek))
      .filter(a => matchesSearch(q, patientById.get(a.patient_id)?.full_name, patientById.get(a.patient_id)?.phone, patientById.get(a.patient_id)?.address, a.service_type, statusLabels[a.status], staffById.get(a.therapist_id)?.full_name, a.visit_address, dateLabel(a.scheduled_start)))
    return [...list].sort((x, y) => new Date(x.scheduled_start) - new Date(y.scheduled_start))
  }, [appts, apptFilter, apptRange, search, patientById, staffById])

  const ledger = useMemo(() => {
    const m = new Map(); const g = id => { if (!m.has(id)) m.set(id, { charged: 0, paid: 0 }); return m.get(id) }
    sessions.forEach(x => { if (isCharged(x.billing_status)) g(x.patient_id).charged += Number(x.session_charge || 0) })
    packages.forEach(x => { if (x.status !== 'cancelled') g(x.patient_id).charged += Number(x.package_price || 0) })
    payments.forEach(x => { if (x.status === 'completed') g(x.patient_id).paid += Number(x.amount) })
    return m
  }, [sessions, packages, payments])
  const balanceRows = useMemo(() => patients.map(x => { const l = ledger.get(x.id) || { charged: 0, paid: 0 }; return { ...x, ...l, due: l.charged - l.paid } }).filter(x => x.charged || x.paid).filter(x => matchesSearch(search, x.full_name, x.phone)).sort((a, b) => b.due - a.due), [patients, ledger, search])
  const paymentRows = useMemo(() => payments.filter(x => matchesSearch(search, patientById.get(x.patient_id)?.full_name, patientById.get(x.patient_id)?.phone)), [payments, patientById, search])
  const dailyPaymentRows = useMemo(() => payments
    .filter(x => x.payment_date && dateKeyInTimezone(x.payment_date, clinicSettings?.timezone || 'Asia/Kolkata') === dailyDate)
    .sort((a, b) => new Date(a.payment_date) - new Date(b.payment_date)), [payments, dailyDate])
  const dailyCompletedRows = useMemo(() => dailyPaymentRows.filter(x => x.status === 'completed'), [dailyPaymentRows])
  const dailyCollected = useMemo(() => dailyCompletedRows.reduce((sum, x) => sum + Number(x.amount || 0), 0), [dailyCompletedRows])
  const dailyMethodTotals = useMemo(() => Object.entries(methodLabels).map(([method, label]) => ({
    method, label,
    amount: dailyCompletedRows.filter(x => x.payment_method === method).reduce((sum, x) => sum + Number(x.amount || 0), 0),
    count: dailyCompletedRows.filter(x => x.payment_method === method).length
  })), [dailyCompletedRows])
  const dailyRefundedRows = useMemo(() => payments.filter(x => x.status === 'refunded' && x.refunded_at && dateKeyInTimezone(x.refunded_at, clinicSettings?.timezone || 'Asia/Kolkata') === dailyDate), [payments, dailyDate])
  const dailyVoidedRows = useMemo(() => dailyPaymentRows.filter(x => x.status === 'void'), [dailyPaymentRows])
  const dailyRefundedAmount = useMemo(() => dailyRefundedRows.reduce((sum, x) => sum + Number(x.amount || 0), 0), [dailyRefundedRows])
  const dailyVoidedAmount = useMemo(() => dailyVoidedRows.reduce((sum, x) => sum + Number(x.amount || 0), 0), [dailyVoidedRows])
  const dailySessionRows = useMemo(() => sessions.filter(x => x.session_date && dateKeyInTimezone(x.session_date, clinicSettings?.timezone || 'Asia/Kolkata') === dailyDate), [sessions, dailyDate])
  const dailySessionCharges = useMemo(() => sumChargedSessions(dailySessionRows), [dailySessionRows])
  const totalDue = useMemo(() => [...ledger.values()].reduce((a, l) => a + Math.max(0, l.charged - l.paid), 0), [ledger])

  const dash = useMemo(() => {
    const [from, to] = clinicPeriodRange(dashPeriod, clinicSettings?.timezone || 'Asia/Kolkata'); const inR = v => { const d = new Date(v); return d >= from && d < to }
    const ss = sessions.filter(x => inR(x.session_date)), pays = payments.filter(x => x.status === 'completed' && inR(x.payment_date))
    const seen = new Set(ss.map(x => x.patient_id)), collected = pays.reduce((a, x) => a + Number(x.amount), 0)
    const charged = sumChargedSessions(ss)
    const src = id => { const pt = patientById.get(id); return pt ? (pt.referral_source === 'Other' ? `Other: ${pt.referral_source_other || '—'}` : pt.referral_source || 'Not recorded') : '—' }
    const ref = new Map(); const rg = k => { if (!ref.has(k)) ref.set(k, { k, newP: 0, visits: 0, collected: 0 }); return ref.get(k) }
    patients.filter(x => inR(x.created_at)).forEach(x => rg(src(x.id)).newP++)
    ss.forEach(x => rg(src(x.patient_id)).visits++); pays.forEach(x => { rg(src(x.patient_id)).collected += Number(x.amount) })
    const th = new Map(); ss.forEach(x => { const k = staffById.get(x.therapist_id)?.full_name || '—'; const r = th.get(k) || { k, visits: 0, charged: 0 }; r.visits++; if (isCharged(x.billing_status)) r.charged += Number(x.session_charge || 0); th.set(k, r) })
    return { newPts: patients.filter(x => inR(x.created_at)).length, seen: seen.size, visits: ss.length, collected, charged, avg: seen.size ? Math.round(collected / seen.size) : 0, missed: appts.filter(a => (a.status === 'cancelled' || a.status === 'no_show') && inR(a.scheduled_start)).length, ref: [...ref.values()].sort((a, b) => b.visits - a.visits), th: [...th.values()] }
  }, [dashPeriod, sessions, payments, patients, appts, patientById, staffById, clinicSettings?.timezone])

  const doctors = useMemo(() => [...new Set(patients.map(x => (x.referring_doctor || '').trim()).filter(Boolean))].sort(), [patients])
  const reportRows = useMemo(() => {
    const [from, to] = reportDateRange(rFrom, rTo, clinicSettings?.timezone || 'Asia/Kolkata')
    return sessions.filter(x => { const d = new Date(x.session_date); return d >= from && d < to }).map(x => ({ ...x, pt: patientById.get(x.patient_id), ap: appts.find(a => a.id === x.appointment_id) }))
      .filter(x => (!rPatient || x.patient_id === rPatient) && (!rDoctor || (x.pt?.referring_doctor || '').trim() === rDoctor))
      .sort((a, b) => new Date(a.session_date) - new Date(b.session_date))
  }, [sessions, appts, patientById, rFrom, rTo, rPatient, rDoctor, clinicSettings?.timezone])
  const reportTotal = sumChargedSessions(reportRows)

  function applyReportRange(range) {
    const now=new Date()
    const today=new Date(now.getFullYear(),now.getMonth(),now.getDate())
    let from=today,to=today
    if(range==='week'){
      const mondayOffset=(today.getDay()+6)%7
      from=new Date(today.getFullYear(),today.getMonth(),today.getDate()-mondayOffset)
      to=new Date(from.getFullYear(),from.getMonth(),from.getDate()+6)
    } else if(range==='month'){
      from=new Date(today.getFullYear(),today.getMonth(),1)
      to=new Date(today.getFullYear(),today.getMonth()+1,0)
    } else if(range==='last'){
      from=new Date(today.getFullYear(),today.getMonth()-1,1)
      to=new Date(today.getFullYear(),today.getMonth(),0)
    } else if(range==='custom') return
    setRFrom(toDateInput(from));setRTo(toDateInput(to))
  }

  function exportCsv() {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const head = ['Date', 'Time', 'Patient', 'Phone', 'Service', 'Therapist', 'Charge', 'Billing']
    const rows = reportRows.map(x => [fmtDay(x.session_date), fmtClock(x.session_date), x.pt?.full_name, x.pt?.phone, x.ap?.service_type, staffById.get(x.therapist_id)?.full_name, x.session_charge, billingLabels[x.billing_status] || x.billing_status])
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([[head, ...rows].map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' })); a.download = `moveup-visits-${rFrom}-to-${rTo}.csv`; a.click()
  }

  function exportDailyCsv() {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const head = ['Entry type', 'Payment date', 'Refund payout date', 'Patient', 'Amount', 'Method', 'Reference', 'Status', 'Refund reason', 'Received by']
    const rows = [
      ...dailyPaymentRows.map(x => ['Payment', new Date(x.payment_date).toLocaleString('en-IN'), '', patientById.get(x.patient_id)?.full_name || '—', x.amount, methodLabels[x.payment_method] || x.payment_method, x.transaction_reference || '', x.status, '', staffById.get(x.received_by)?.full_name || (x.received_by === session.user.id ? 'You' : '—')]),
      ...dailyRefundedRows.map(x => ['Refund', '', new Date(x.refunded_at).toLocaleString('en-IN'), patientById.get(x.patient_id)?.full_name || '—', x.amount, methodLabels[x.payment_method] || x.payment_method, x.transaction_reference || '', 'refunded', x.refund_reason || '', staffById.get(x.refunded_by)?.full_name || '—'])
    ]
    const a = document.createElement('a')
    const url = URL.createObjectURL(new Blob([[head, ...rows].map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }))
    a.href = url
    a.download = `moveup-daily-collections-${dailyDate}.csv`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function openPay(pid) {
    setPayError('')
    const patientId=typeof pid==='string'?pid:''
    const balance=patientId?(ledger.get(patientId)?.charged||0)-(ledger.get(patientId)?.paid||0):0
    setPayForm({ keep: activeTab === 'patients' && !!profileId, patient_id: patientId, amount: balance>0?String(Math.round(balance*100)/100):'', payment_method: 'upi', date: todayStr(), transaction_reference: '', notes: '' })
  }
  async function savePayment(e) {
    e.preventDefault(); setPayError('')
    const f = payForm, amt = Number(f.amount)
    if (!f.patient_id) { setPayError('Choose a patient.'); return }
    if (!Number.isFinite(amt) || amt <= 0) { setPayError('Enter an amount above 0.'); return }
    setPayBusy(true)
    try {
      const { error } = await supabase.from('payments').insert({ patient_id: f.patient_id, appointment_id: f.appointment_id || null, amount: amt, payment_method: f.payment_method, payment_date: new Date(`${f.date}T12:00`).toISOString(), transaction_reference: f.transaction_reference.trim() || null, notes: f.notes.trim() || null, received_by: session.user.id, status: 'completed' })
      if (error) throw error
      setPayForm(null); if (f.afterCompletion) { setUndoStatus(null); if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current) }; if (!f.keep) { setActiveTab('payments'); setPayView('payments'); setSearch('') } await loadData(); setNotice('✓ Payment recorded.')
    } catch (error) { setPayError(error.message || 'Could not save the payment.') }
    finally { setPayBusy(false) }
  }
  async function markPayment(x, status) {
    if (status === 'refunded') {
      const reason = window.prompt('Reason for refund (required):')
      if (reason === null) return
      if (reason.trim().length < 5) { setNotice('Enter a refund reason of at least 5 characters.'); return }
      const { error } = await supabase.rpc('set_payment_refund', {p_payment_id:x.id,p_refund_reason:reason.trim()})
      if (error) { setNotice(`Could not record the refund: ${error.message}`); return }
      await loadData()
      setNotice('✓ Refund recorded with its payout date and reason.')
      return
    }
    const reason = window.prompt('Reason for voiding this payment (required):')
    if (reason === null) return
    if (reason.trim().length < 5) { setNotice('Enter a void reason of at least 5 characters.'); return }
    const { error } = await supabase.rpc('set_payment_void', {p_payment_id:x.id,p_void_reason:reason.trim()})
    if (error) { setNotice(`Could not void the payment: ${error.message}`); return }
    await loadData(); setNotice('✓ Payment voided with reason recorded.')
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
      if (!done.length) stage = open.length ? 'scheduled' : 'new'
      else stage = (upcoming.length || (now - new Date(last)) / 864e5 <= STAGE_DAYS) ? 'active' : 'inactive'
      const l = ledger.get(pt.id) || { charged: 0, paid: 0 }
      return { ...pt, stage, next: upcoming[0] || null, last, done: done.length, overdue, due: l.charged - l.paid }
    })
  }, [patients, appts, sessions, ledger])
  const stageCounts = useMemo(() => { const c = { all: pipeline.length }; stageOrder.forEach(k => { c[k] = pipeline.filter(x => x.stage === k).length }); return c }, [pipeline])
  const stageRows = useMemo(() => {
    const q = search.toLowerCase()
    return pipeline.filter(x => (stageFilter === 'all' || x.stage === stageFilter) && matchesSearch(q, x.full_name, x.phone, x.address, x.referring_doctor))
      .sort((a, b) => stageOrder.indexOf(a.stage) - stageOrder.indexOf(b.stage) || (a.full_name || '').localeCompare(b.full_name || ''))
  }, [pipeline, stageFilter, search])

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
    const cancelledAppointmentsByDate = buildCancelledAppointmentCounts(appts, profileId, year, month)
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
      const cancelledCounts = cancelledAppointmentsByDate.get(dateKey) || { cancelled: 0, noShow: 0 }
      const status = visitCount ? 'visit' : cancelledCounts.cancelled || cancelledCounts.noShow ? 'cancelled' : 'empty'
      return { key: dateKey, day, dateKey, status, visitCount, cancelledCount: cancelledCounts.cancelled, noShowCount: cancelledCounts.noShow, isToday: dateKey === todayStr() }
    })
    return {
      monthLabel: firstDay.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
      cells,
      visitedDays: completedDates.size,
      completedSessions: patientSessions.length,
      sessionCharges,
      paymentsReceived
    }
  }, [profileId, calendarMonth, sessions, packages, payments, appts])

  function goTab(tab) { setActiveTab(tab); setSearch(''); setProfileId(null); setSidebarOpen(false); setNotice(''); setUndoStatus(null) }
  function openProfile(id) {
    const now = new Date()
    setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1))
    setProfileId(id); setActiveTab('patients'); setSearch('')
  }

  function openAppt(patientId, appt) {
    setAError(''); setAAck(false)
    if (appt) {
      const d = new Date(appt.scheduled_start), e = new Date(appt.scheduled_end)
      setAForm({ keep: ['patients', 'requests'].includes(activeTab), id: appt.id, patient_id: appt.patient_id, date: toDateInput(d), time: toTimeInput(d), duration: String(Math.round((e - d) / 60000)), therapist_id: appt.therapist_id || session.user.id, service_type: appt.service_type, visit_address: appt.visit_address })
    } else {
      const pt = patientById.get(patientId)
      setAForm({ keep: ['patients', 'requests'].includes(activeTab), id: null, patient_id: patientId || '', date: '', time: '', duration: '60', therapist_id: session.user.id, service_type: '', visit_address: pt?.address || '' })
    }
  }
  function closeAppt() { if (!aBusy) setAForm(null) }
  function setA(key, value) {
    setAForm(p => {
      const n = { ...p, [key]: value }
      if (key === 'patient_id') n.visit_address = patientById.get(value)?.address || ''
      return n
    })
    setAAck(false)
  }

  async function saveAppt(e) {
    e.preventDefault(); setAError('')
    const f = aForm
    if (!f.patient_id) { setAError('Choose a patient.'); return }
    if (!f.date || !f.time) { setAError('Choose a date and start time.'); return }
    if (!f.service_type) { setAError('Choose the service.'); return }
    if (f.visit_address.trim().length < 3) { setAError('Enter the visit address.'); return }
    const patientName = patientById.get(f.patient_id)?.full_name || 'this patient'
    const [hh, mm] = f.time.split(':').map(Number)
    const endMinutes = hh * 60 + mm + Number(f.duration)
    const endLabel = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`
    if (!window.confirm(`${f.id ? 'Confirm these appointment changes?' : 'Confirm this appointment?'}\n\nPatient: ${patientName}\nDate: ${f.date}\nTime: ${f.time}–${endLabel}\n\nAre these details correct?`)) return
    const start = new Date(`${f.date}T${f.time}`)
    if (Number.isNaN(start.getTime())) { setAError('That date or time is not valid.'); return }
    const end = new Date(start.getTime() + Number(f.duration) * 60000)
    const travelBuffer = Math.max(0, Number(clinicSettings?.travel_buffer_minutes ?? 30))
    const bufferOnlyVisit = appts.find(existing => existing.id !== f.id
      && existing.therapist_id === f.therapist_id
      && existing.status !== 'cancelled'
      && start.getTime() < new Date(existing.scheduled_end).getTime() + travelBuffer * 60000
      && end.getTime() > new Date(existing.scheduled_start).getTime() - travelBuffer * 60000
      && !(start.getTime() < new Date(existing.scheduled_end).getTime() && end.getTime() > new Date(existing.scheduled_start).getTime()))
    if (bufferOnlyVisit) {
      const otherPatient = patientById.get(bufferOnlyVisit.patient_id)?.full_name || 'another patient'
      const otherTime = `${fmtClock(bufferOnlyVisit.scheduled_start)}–${fmtClock(bufferOnlyVisit.scheduled_end)}`
      if (!window.confirm(`Travel buffer warning\n\nThis visit is close to ${otherPatient}'s appointment (${otherTime}). The recommended travel buffer is ${travelBuffer} minutes.\n\nDo you want to continue anyway?`)) return
    }
    setABusy(true)
    try {
      const isFirstWelcome = !f.id && f.keep
        && !sessions.some(item => item.patient_id === f.patient_id)
        && !appts.some(item => item.patient_id === f.patient_id && isOpenStatus(item.status))
      const row = { patient_id: f.patient_id, therapist_id: f.therapist_id, scheduled_start: start.toISOString(), scheduled_end: end.toISOString(), visit_address: f.visit_address.trim(), service_type: f.service_type }
      let { error } = await supabase.rpc('save_appointment', {
        p_appointment_id: f.id || null, p_patient_id: f.patient_id,
        p_therapist_id: f.therapist_id || null,
        p_scheduled_start: start.toISOString(), p_scheduled_end: end.toISOString(),
        p_visit_address: f.visit_address.trim(), p_service_type: f.service_type,
        p_status: 'confirmed', p_override_reason: null
      })
      if (error && (error.code === '23P01' || String(error.message||'').includes('THERAPIST_TIME_CONFLICT'))) {
        const reason = window.prompt('This therapist has another visit within the booking/travel buffer. Enter an admin reason to book anyway, or press Cancel to choose another time.')
        if (reason === null) throw new Error('Booking cancelled. Choose another time or therapist.')
        if (reason.trim().length < 5) throw new Error('Override reason must be at least 5 characters.')
        const retry = await supabase.rpc('save_appointment', {
          p_appointment_id: f.id || null, p_patient_id: f.patient_id,
          p_therapist_id: f.therapist_id || null,
          p_scheduled_start: start.toISOString(), p_scheduled_end: end.toISOString(),
          p_visit_address: f.visit_address.trim(), p_service_type: f.service_type,
          p_status: 'confirmed', p_override_reason: reason.trim()
        })
        error = retry.error
      }
      if (error) throw error
      setAForm(null); if (!f.keep) { setActiveTab('appointments'); setSearch(''); setApptFilter('open') }
      await loadData()
      setNotice(f.id ? '✓ Visit updated.' : '✓ Visit scheduled.')
      if (isFirstWelcome) {
        const patient = patientById.get(f.patient_id)
        if (patient) openMsg(patient, 'firstVisit', { ...row, status: 'confirmed' })
      }
    } catch (error) { setAError(error.message || 'Could not save the visit.') }
    finally { setABusy(false) }
  }

  function canCloseVisit(a) {
    return !!a?.scheduled_start && new Date(a.scheduled_start).getTime() <= Date.now()
  }

  async function updateVisitProgress(a, progress) {
    setNotice('')
    const {data,error}=await supabase.rpc('set_appointment_visit_progress',{p_appointment_id:a.id,p_progress:progress})
    if(error){setNotice(`Could not update visit progress: ${error.message}`);return}
    setAppts(rows=>rows.map(row=>row.id===a.id?{...row,...data}:row))
    setNotice(progress==='on_the_way'?'✓ Visit progress updated: On the way.':'✓ Visit marked as started.')
  }

  async function changeStatus(a, status) {
    if (status === 'confirmed') {
      const patientName = patientById.get(a.patient_id)?.full_name || 'this patient'
      const when = new Date(a.scheduled_start)
      const dateText = when.toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' })
      const timeText = when.toLocaleTimeString('en-IN', { hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
      if (!window.confirm(`Confirm appointment?\n\nPatient: ${patientName}\nDate: ${dateText}\nTime: ${timeText}\n\nAre you sure you want to mark this appointment as confirmed?`)) return
    }
    let overrideReason = null
    if (['completed','no_show'].includes(status) && !canCloseVisit(a)) {
      if (currentRole !== 'admin') { setNotice('This visit cannot be completed or marked no-show before its scheduled start time.'); return }
      overrideReason = window.prompt('This visit has not started yet. Enter an administrative override reason (at least 5 characters):')
      if (overrideReason === null) return
      if (overrideReason.trim().length < 5) { setNotice('The override reason must contain at least 5 characters.'); return }
    }
    let reason = null
    if (status === 'cancelled') { reason = window.prompt('Reason for cancelling this visit (required):'); if (reason === null) return; if (reason.trim().length < 3) { setNotice('Please enter a cancellation reason (at least 3 characters).'); return }; if (!window.confirm(`Confirm cancellation for ${patientById.get(a.patient_id)?.full_name || 'this patient'}?\\n\\nReason: ${reason.trim()}`)) return }
    if (status === 'no_show') { reason = window.prompt('Reason for marking this visit as no-show (required):'); if (reason === null) return; if (reason.trim().length < 3) { setNotice('Please enter a no-show reason (at least 3 characters).'); return }; if (!window.confirm('Confirm no-show for this visit?')) return }
    setNotice('')
    const { data, error } = await supabase.rpc('set_appointment_status', {
      p_appointment_id: a.id, p_status: status, p_reason: reason?.trim() || null,
      p_override_reason: overrideReason?.trim() || null
    })
    if (error) { setNotice(`Could not update the visit: ${error.message}`); return }
    const updated = data || { ...a, status, cancellation_reason: reason, status_reason: reason }
    setAppts(cur => cur.map(x => x.id === a.id ? { ...x, ...updated } : x))
    setUndoStatus({kind:'status',id:a.id,previousStatus:a.status,previousReason:a.cancellation_reason||a.status_reason||null})
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    undoTimerRef.current=window.setTimeout(()=>setUndoStatus(current=>current?.id===a.id?null:current),10000)
    if (status === 'confirmed') {
      const patient = patientById.get(a.patient_id)
      if (patient && normalizeIndianPhone(patient.phone)) {
        setNotice('✓ Visit confirmed. Review the prefilled WhatsApp message, then open WhatsApp to send it.')
        openMsg(patient, 'confirmedVisit', { ...a, ...updated })
      } else {
        setNotice('✓ Visit confirmed. Add a valid patient mobile number to prepare a WhatsApp message.')
      }
    } else setNotice(status === 'cancelled' ? '✓ Visit cancelled.' : status === 'no_show' ? '✓ Visit marked as no-show.' : '✓ Visit updated.')
  }

  async function undoAppointmentStatus() {
    if (!undoStatus) return
    const snapshot=undoStatus
    const restoreReason=['cancelled','no_show'].includes(snapshot.previousStatus)?snapshot.previousReason:null
    const result = snapshot.kind === 'completed'
      ? await supabase.rpc('undo_appointment_completion',{p_appointment_id:snapshot.id,p_session_record_id:snapshot.sessionRecordId,p_previous_status:snapshot.previousStatus})
      : await supabase.rpc('set_appointment_status',{p_appointment_id:snapshot.id,p_status:snapshot.previousStatus,p_reason:restoreReason,p_override_reason:null})
    const {data,error}=result
    if(error){setNotice(`Could not undo the status change: ${error.message}`);return}
    setAppts(rows=>rows.map(row=>row.id===snapshot.id?{...row,...(data||{}),status:snapshot.previousStatus,cancellation_reason:restoreReason,status_reason:restoreReason}:row))
    setUndoStatus(null); if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    await loadData()
    setNotice('✓ Appointment status restored.')
  }

  function openComplete(a) {
    let overrideReason = null
    if (!canCloseVisit(a)) {
      if (currentRole !== 'admin') { setNotice('Mark completed is available only after the scheduled visit start time.'); return }
      overrideReason = window.prompt('This visit has not started yet. Enter an administrative override reason (at least 5 characters):')
      if (overrideReason === null) return
      if (overrideReason.trim().length < 5) { setNotice('The override reason must contain at least 5 characters.'); return }
    }
    setCError('')
    setCForm({ appt: a, charge: patientById.get(a.patient_id)?.default_session_fee ?? '', billing_status: 'billed', overrideReason: overrideReason?.trim() || null })
  }
  async function saveComplete(e) {
    e.preventDefault(); setCError('')
    const { appt, charge, billing_status } = cForm
    if (!canCloseVisit(appt) && !(currentRole === 'admin' && cForm.overrideReason)) { setCError('This visit has not started yet. Completion is locked until the scheduled start time.'); return }
    const fee = charge === '' ? null : Number(charge)
    if (fee !== null && (!Number.isFinite(fee) || fee < 0)) { setCError('Charge must be a number, 0 or more.'); return }
    if (!window.confirm(`Confirm completion?\\n\\nPatient: ${patientById.get(appt.patient_id)?.full_name || 'Patient'}\\nDate: ${fmtDay(appt.scheduled_start)}\\nTime: ${fmtClock(appt.scheduled_start)}\\nCharge: ${fee === null ? 'Not set' : money(fee)}\\nBilling: ${billingLabels[billing_status]}\\n\\nThis will create a completed visit record.`)) return
    setCBusy(true)
    try {
      const { error: statusError } = await supabase.rpc('set_appointment_status', {
        p_appointment_id: appt.id, p_status: 'completed', p_reason: null,
        p_override_reason: cForm.overrideReason || null
      })
      if (statusError) throw statusError
      const { data: sessionRecord, error } = await supabase.from('session_records').insert({
        appointment_id: appt.id, patient_id: appt.patient_id, therapist_id: appt.therapist_id || session.user.id,
        session_date: appt.scheduled_start, session_charge: fee, billing_status
      }).select('id,created_at,patient_package_id,session_charge,billing_status').single()
      if (error) {
        await supabase.rpc('set_appointment_status', {
          p_appointment_id: appt.id, p_status: appt.status, p_reason: null, p_override_reason: null
        })
        throw new Error(error.code === '23505' ? 'This visit is already marked completed.' : error.message)
      }
      setCForm(null)
      setUndoStatus({kind:'completed',id:appt.id,sessionRecordId:sessionRecord.id,previousStatus:appt.status,previousReason:appt.cancellation_reason||null})
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current=window.setTimeout(()=>setUndoStatus(current=>current?.id===appt.id?null:current),10000)
      await loadData()
      const recordedFee = sessionRecord.session_charge === null ? 0 : Number(sessionRecord.session_charge || 0)
      const recordedBillingStatus = sessionRecord.billing_status || billing_status
      if (sessionRecord.patient_package_id) {
        setNotice('✓ Visit completed. One session was automatically deducted from the patient’s active package.')
      } else if (recordedBillingStatus !== 'waived' && recordedFee > 0) {
        setPayError('')
        setPayForm({keep: activeTab === 'patients' && !!profileId, patient_id: appt.patient_id, appointment_id: appt.id, amount: String(recordedFee), payment_method: 'upi', date: todayStr(), transaction_reference: '', notes: `Payment for visit on ${fmtDay(appt.scheduled_start)}`, afterCompletion: true})
        setNotice('✓ Visit completed. Record the payment now or choose Pay later.')
      } else {
        setNotice('✓ Visit marked completed.')
      }
      const patient = patientById.get(appt.patient_id)
      if (patient && normalizeIndianPhone(patient.phone)) {
        const timeZone = clinicSettings?.timezone || 'Asia/Kolkata'
        const currentClinicDate = dateKeyInTimezone(new Date(), timeZone)
        const previousClinicDates = sessions
          .filter(item => item.patient_id === appt.patient_id && item.session_date)
          .map(item => dateKeyInTimezone(item.session_date, timeZone))
        const treatmentDay = getTreatmentDayNumber(previousClinicDates, currentClinicDate)
        openMsg(patient, 'treatmentDay', { ...appt, status: 'completed' }, { treatmentDay })
      } else {
        setNotice('✓ Visit completed. Add a valid patient mobile number to prepare a WhatsApp message.')
      }
    } catch (error) { setCError(error.message || 'Could not complete the visit.') }
    finally { setCBusy(false) }
  }

  if (!supabase) return <div className="admin-shell"><div className="admin-card"><img src={moveupLogo} alt="MoveUp Physiotherapy"/><h1>Admin service unavailable</h1><p>Supabase configuration is missing. Please check the website environment variables.</p><a href="/">Return to website</a></div></div>
  if (!authReady) return <div className="admin-shell"><div className="admin-card">Loading secure sign-in…</div></div>
  if (recoveryMode) return <div className="admin-shell"><form className="admin-login admin-card" onSubmit={saveNewPassword}><img src={moveupLogo} alt="MoveUp Physiotherapy"/><span className="admin-eyebrow">ACCOUNT RECOVERY</span><h1>Set a new password</h1><p>Choose a new password for your MoveUp workspace account.</p><label>New password<input type="password" autoComplete="new-password" minLength={8} required value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="At least 8 characters"/></label><label>Confirm new password<input type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Enter it again"/></label>{recoveryError&&<div className="admin-error"><AlertCircle size={16}/>{recoveryError}</div>}<button className="admin-primary" disabled={authBusy}>{authBusy?'Updating…':'Update password'}</button></form></div>
  if (!session) return <div className="admin-shell"><form className="admin-login admin-card" onSubmit={resetMode ? sendPasswordReset : signIn}><img src={moveupLogo} alt="MoveUp Physiotherapy"/><span className="admin-eyebrow">PRIVATE MANAGEMENT PORTAL</span><h1>{resetMode ? 'Reset your password' : 'MoveUp workspace sign in'}</h1><p>{resetMode ? 'Enter your account email address. We will email a secure password reset link.' : 'Sign in to access your practice workspace.'}</p><label>Email address<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label>{!resetMode&&<label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Your password"/></label>}{authError&&<div className="admin-error"><AlertCircle size={16}/>{authError}</div>}{resetMessage&&<div className="admin-success">{resetMessage}</div>}<button className="admin-primary" disabled={authBusy}>{authBusy ? 'Please wait…' : resetMode ? 'Send reset link' : 'Sign in securely'}</button><button type="button" className="admin-text-button" onClick={()=>{setResetMode(v=>!v);setAuthError('');setResetMessage('')}}>{resetMode ? '← Back to sign in' : 'Forgot your password?'}</button><a className="admin-back" href="/">← Back to public website</a></form></div>
  if (!adminVerified) return <div className="admin-shell"><div className="admin-card"><img src={moveupLogo} alt="MoveUp Physiotherapy"/><h1>Checking staff access…</h1>{authError&&<div className="admin-error">{authError}</div>}<button className="admin-primary" onClick={signOut}>Sign out</button></div></div>

  const inProfile = activeTab === 'patients' && profileId ? patientById.get(profileId) : null
  let prof = null
  if (inProfile) {
    const myAppts = appts.filter(a => a.patient_id === inProfile.id).sort((a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start))
    const events = [
      ...sessions.filter(x => x.patient_id === inProfile.id).map(x => ({ key: 's' + x.id, date: x.session_date, kind: 'visit', sr: x, ap: appts.find(a => a.id === x.appointment_id), charge: isCharged(x.billing_status) ? Number(x.session_charge || 0) : 0, paid: 0 })),
      ...packages.filter(x => x.patient_id === inProfile.id && x.status !== 'cancelled').map(x => ({ key: 'pkg' + x.id, date: x.purchased_at, kind: 'package', pkg: x, charge: Number(x.package_price || 0), paid: 0 })),
      ...payments.filter(x => x.patient_id === inProfile.id).map(x => ({ key: 'p' + x.id, date: x.payment_date, kind: 'payment', pay: x, charge: 0, paid: x.status === 'completed' ? Number(x.amount) : 0 }))
    ].sort((a, b) => new Date(a.date) - new Date(b.date))
    let bal = 0; events.forEach(e => { bal += e.charge - e.paid; e.bal = bal })
    const charged = events.reduce((a, e) => a + e.charge, 0), paid = events.reduce((a, e) => a + e.paid, 0)
    const pipe = pipeline.find(x => x.id === inProfile.id)
    prof = { pt: inProfile, stage: pipe?.stage || 'new', next: pipe?.next || null, myAppts, events: [...events].reverse(), charged, paid, due: charged - paid, done: events.filter(e => e.kind === 'visit').length, upcoming: myAppts.filter(a => isOpenStatus(a.status) && new Date(a.scheduled_end) >= new Date()).length, missed: myAppts.filter(a => a.status === 'cancelled' || a.status === 'no_show').length }
  }
  const titles = { dashboard: 'Dashboard', today: 'Today’s visits', requests: 'Bookings', patients: 'Patients', appointments: 'Appointments', payments: 'Payments', reports: 'Visit reports', finance: 'Finance & expenses', crm: 'Clinic management', settings: 'Clinic settings' }
  const recordCount = activeTab === 'requests' ? reqRows.length : activeTab === 'appointments' ? filteredAppts.length : activeTab === 'payments' ? (payView === 'balances' ? balanceRows.length : payView === 'payments' ? paymentRows.length : dailyPaymentRows.length) : stageRows.length
  const placeholders = { requests: 'Search booking name, phone, area or service', patients: 'Search patient name, phone or address', appointments: 'Search patient name, phone, service or therapist', payments: 'Search patient name or phone' }
  const noticeOk = notice.startsWith('✓')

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
      <span className="admin-eyebrow">MANAGEMENT</span>
      {canAccess('manage_appointments')&&<button className={activeTab==='today'?'selected':''} onClick={()=>goTab('today')}><Route size={18}/> Today <b>{todayVisits.length}</b></button>}
      <button className={activeTab==='dashboard'?'selected':''} onClick={()=>goTab('dashboard')}><LayoutDashboard size={18}/> Dashboard</button>
      {canAccess('manage_patients')&&<button className={activeTab==='patients'&&stageFilter==='new_requests'?'selected':''} onClick={()=>{setStageFilter('new_requests');goTab('patients')}}><ClipboardList size={18}/> New requests {pendingCount>0&&<b>{pendingCount}</b>}</button>}
      {canAccess('manage_appointments')&&<button className={activeTab==='appointments'?'selected':''} onClick={()=>goTab('appointments')}><CalendarDays size={18}/> Appointments {todayOpenAppts>0&&<b aria-label={`${todayOpenAppts} open visits today`}>{todayOpenAppts}</b>}</button>}
      {canAccess('manage_patients')&&<button className={activeTab==='patients'?'selected':''} onClick={()=>goTab('patients')}><Users size={18}/> Patients</button>}
      {canAccess('manage_billing')&&<button className={activeTab==='payments'?'selected':''} onClick={()=>goTab('payments')}><Wallet size={18}/> Payments</button>}
      {(currentRole==='admin'||currentRole==='physiotherapist')&&<button className={activeTab==='crm'?'selected':''} onClick={()=>goTab('crm')}><ClipboardList size={18}/> Clinic management</button>}
      {currentRole==='admin'&&<button className={activeTab==='finance'?'selected':''} onClick={()=>goTab('finance')}><Wallet size={18}/> Finance & expenses</button>}
      {canViewReports&&<button className={activeTab==='reports'?'selected':''} onClick={()=>goTab('reports')}><FileText size={18}/> Reports</button>}
      {currentRole==='admin'&&<button className={activeTab==='settings'?'selected':''} onClick={()=>{setSettingsForm(clinicSettings||{clinic_name:'',primary_colour:'#173f38',currency_code:'INR',timezone:'Asia/Kolkata',slot_length_minutes:60,default_session_fee:0,travel_buffer_minutes:30,working_hours:{}});setSettingsError('');goTab('settings')}}>Clinic settings</button>}
      <a href="/">View public website ↗</a>
      <button className="admin-logout" onClick={signOut}><LogOut size={17}/> Sign out</button>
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
            {activeTab==='dashboard'&&!prof&&<p>Hello {greetingName || 'MoveUp Team'}!</p>}
          </div>
        </div>
        <div className="admin-header-actions"><details className="admin-profile-menu"><summary aria-label="Open profile menu">{session.user.email?.split('@')[0] || 'Profile'} <span aria-hidden="true">▾</span></summary><div><strong>{session.user.email}</strong><small>Signed in to {clinicSettings?.clinic_name || 'your workspace'}</small><button type="button" onClick={signOut}><LogOut size={15}/> Sign out</button></div></details><button className="admin-refresh" onClick={loadData} disabled={dataBusy}><RefreshCw size={16} className={dataBusy?'spin':''}/> <span>Refresh</span></button></div>
      </header>
      {['requests','appointments','patients'].includes(activeTab)&&!prof&&<section className="admin-stats">
        {activeTab==='appointments' ? <>
          <article><span><CalendarDays/></span><div><small>Total appointments</small><strong>{appts.length}</strong></div></article>
          <article><span><Clock3/></span><div><small>Upcoming / open</small><strong>{openAppts}</strong></div></article>
          <article><span><CheckCircle2/></span><div><small>Completed</small><strong>{appts.filter(item=>item.status==='completed').length}</strong></div></article>
        </> : activeTab==='patients' ? <>
          <article><span><Users/></span><div><small>Registered patients</small><strong>{patients.length}</strong></div></article>
          <article><span><CalendarDays/></span><div><small>First visit scheduled</small><strong>{stageCounts.scheduled}</strong></div></article>
          <article><span><Activity/></span><div><small>In treatment</small><strong>{stageCounts.active}</strong></div></article>
        </> : <>
          <article><span><ClipboardList/></span><div><small>Total requests</small><strong>{requests.length}</strong></div></article>
          <article><span><Clock3/></span><div><small>Pending requests</small><strong>{pendingCount}</strong></div></article>
          <article><span><Users/></span><div><small>Registered patients</small><strong>{patients.length}</strong></div></article>
        </>}
      </section>}
      {notice&&<div className={noticeOk?'admin-notice ok admin-toast':'admin-notice admin-toast'} role="status" aria-live="polite">{noticeOk?<CheckCircle2 size={16}/>:<AlertCircle size={16}/>}<span>{notice.replace(/^✓ /,'')}</span>{undoStatus&&<button type="button" className="admin-mini" onClick={undoAppointmentStatus}>Undo · 10 sec</button>}<button type="button" className="admin-toast-dismiss" aria-label="Dismiss notification" onClick={()=>{setNotice('');setUndoStatus(null)}}>×</button></div>}
      {['requests','appointments','patients','payments'].includes(activeTab)&&!prof&&<div className="admin-toolbar">
        {!(activeTab==='payments'&&payView==='daily')&&<div className="admin-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={placeholders[activeTab]}/></div>}
        {activeTab==='requests'&&canAccess('manage_patients')&&<select className="appt-filter" value={reqFilter} onChange={e=>setReqFilter(e.target.value)} aria-label="Filter bookings"><option value="open">Needs action</option><option value="registered">Registered</option><option value="dismissed">Dismissed</option><option value="all">All bookings</option></select>}{activeTab==='appointments'&&<><select className="appt-filter" value={apptFilter} onChange={e=>setApptFilter(e.target.value)} aria-label="Filter visit status"><option value="open">Upcoming / open</option><option value="completed">Completed</option><option value="closed">Cancelled / no-show</option><option value="all">All statuses</option></select><div className="appt-range-tabs" role="group" aria-label="Appointment date range">{[['today','Today'],['week','This week'],['all','All']].map(([value,label])=><button key={value} type="button" aria-pressed={apptRange===value} onClick={()=>setApptRange(value)}>{label}</button>)}</div><button type="button" className="admin-primary admin-add" onClick={()=>openAppt('')}><Plus size={16}/> Add appointment</button><button type="button" className="admin-mini" onClick={()=>openMonthlySchedule('')}>Set monthly schedule</button><label className="monthly-toolbar-month">Month<input type="month" min={currentMonthValue()} value={scheduleMonth} onChange={e=>setScheduleMonth(e.target.value)}/></label><button type="button" className="admin-mini primary" disabled={monthlyBusy||!activeMonthlySchedules} onClick={generateForAllScheduledPatients}>{monthlyBusy?'Generating…':`Generate for all (${activeMonthlySchedules})`}</button></>}
        <span>{recordCount} records</span>
        {activeTab==='requests'&&<></>}
      {activeTab==='payments'&&canAccess('manage_billing')&&<><select className="appt-filter" value={payView} onChange={e=>setPayView(e.target.value)} aria-label="Payments view"><option value="balances">Patient balances</option><option value="payments">All payments</option><option value="daily">Daily collections</option></select>{payView==='daily'&&<><label className="daily-date-filter">Date<input type="date" value={dailyDate} onChange={e=>setDailyDate(e.target.value)}/></label><button type="button" className="admin-mini primary" onClick={()=>window.print()}><Printer size={14}/> Print closing</button><button type="button" className="admin-mini" onClick={exportDailyCsv} disabled={!dailyPaymentRows.length}><Download size={14}/> CSV</button></>}<button type="button" className="admin-primary admin-add" onClick={openPay}><Plus size={16}/> Record payment</button></>}</div>}



      {activeTab==='finance'&&currentRole==='admin'&&<ClinicFinance workspaceId={workspaceId} currentUserId={session?.user?.id} onRefresh={loadData}/>}
      {activeTab==='crm'&&(currentRole==='admin'||currentRole==='physiotherapist')&&<ClinicCrmModules workspaceId={workspaceId} userId={session?.user?.id} role={currentRole} clinicSettings={clinicSettings}/>}
      {activeTab==='today'&&canAccess('manage_appointments')&&<section className="today-visits-screen">
        <div className="today-visits-heading"><div><span className="admin-eyebrow">HOME VISIT ROUTE</span><h2>{new Date().toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',timeZone:clinicSettings?.timezone||'Asia/Kolkata'})}</h2><p>{todayVisits.length} open visit{todayVisits.length===1?'':'s'} · ordered by scheduled time</p></div>
          <div className="today-header-actions">{installPrompt&&<button type="button" className="admin-mini primary" onClick={installMoveUp}>Install MoveUp</button>}
            {currentRole==='admin'&&<label className="today-therapist-filter">Therapist<select value={todayTherapistId} onChange={e=>setTodayTherapistId(e.target.value)}><option value="">All therapists</option>{staff.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}</select></label>}
          </div>
        </div>
        {todayVisits.length>1&&mapsRoute(todayVisits)&&<a className="admin-mini primary today-route-link" href={mapsRoute(todayVisits)} target="_blank" rel="noreferrer"><Route size={16}/> Open today’s route in Google Maps <Navigation size={15}/></a>}
        <div className="today-visit-list">{todayVisits.map((a,index)=>{const pt=patientById.get(a.patient_id);const progress=a.visit_progress||'scheduled';const phone=String(pt?.phone||'').replace(/\\D/g,'');return <article className="today-visit-card" key={a.id}>
          <div className="today-visit-top"><span className="today-stop-number">{index+1}</span><div className="today-visit-time"><strong>{fmtClock(a.scheduled_start)}–{fmtClock(a.scheduled_end)}</strong><small>{a.service_type}</small></div><span className={`today-progress progress-${progress}`}>{progressLabels[progress]||'Scheduled'}</span></div>
          <div className="today-visit-patient"><h3>{pt?.full_name||'Patient'}</h3><span>{displayPhone(pt?.phone)}</span></div>
          <p className="today-visit-address"><MapPin size={16}/>{a.visit_address||'Visit address not available'}</p>
          {currentRole==='admin'&&<p className="today-visit-therapist">{staffById.get(a.therapist_id)?.full_name||'Therapist not assigned'}</p>}
          <div className="today-visit-actions">{phone.length>=10&&<a className="admin-mini" href={`tel:${phone.length===10?'+91'+phone:'+'+phone}`}><Phone size={15}/> Call</a>}{pt?.phone&&<a className="admin-mini" href={waLink(pt.phone,`Hello ${pt.full_name||'there'}, this is your MoveUp physiotherapist. I am coordinating your home visit today.`)} target="_blank" rel="noreferrer"><MessageCircle size={15}/> WhatsApp</a>}{a.visit_address&&<a className="admin-mini" href={mapsDestination(a.visit_address)} target="_blank" rel="noreferrer"><Navigation size={15}/> Navigate</a>}</div>
          <div className="today-visit-step-actions">{progress==='scheduled'&&<button type="button" className="admin-mini primary" onClick={()=>updateVisitProgress(a,'on_the_way')}><CarFront size={15}/> On the way</button>}{progress==='on_the_way'&&<button type="button" className="admin-mini primary" onClick={()=>updateVisitProgress(a,'started')}><Play size={15}/> Start visit</button>}{progress==='started'&&<button type="button" className="admin-mini primary" disabled={!canCloseVisit(a)&&currentRole!=='admin'} onClick={()=>openComplete(a)}><Check size={15}/> Done · Complete & bill</button>}{progress==='done'&&<span className="today-completed-label"><CheckCircle2 size={15}/> Completed</span>}</div>
        </article>})}{!todayVisits.length&&<div className="admin-card today-empty"><CalendarDays size={28}/><h3>No open home visits today</h3><p>Your assigned visits will appear here in scheduled-time order.</p><button type="button" className="admin-mini" onClick={()=>goTab('appointments')}>View all appointments</button></div>}</div>
      </section>}

      {activeTab==='appointments'&&canAccess('manage_appointments')&&<div className="admin-table-wrap"><table className="admin-table">
        <thead><tr><th>When</th><th>Patient</th><th>Service</th><th>Therapist</th><th>Visit address</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{filteredAppts.map((a,index)=>{ const pt=patientById.get(a.patient_id); const sr=sessionByAppt.get(a.id); const tz=clinicSettings?.timezone||'Asia/Kolkata'; const dateKey=dateKeyInTimezone(a.scheduled_start,tz); const previousDate=index?dateKeyInTimezone(filteredAppts[index-1].scheduled_start,tz):''; return <Fragment key={a.id}>{dateKey!==previousDate&&<tr className="appt-date-group"><td colSpan="7">{new Date(a.scheduled_start).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',timeZone:tz})}</td></tr>}<tr>
          <td className="appt-when"><strong>{new Date(a.scheduled_start).toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short'})} · {fmtClock(a.scheduled_start)}–{fmtClock(a.scheduled_end)}</strong></td>
          <td>{pt?<button type="button" className="linklike" onClick={()=>openProfile(pt.id)}>{pt.full_name}</button>:'—'}<small className="nowrap">{displayPhone(pt?.phone)}</small></td>
          <td>{a.service_type}</td>
          <td>{staffById.get(a.therapist_id)?.full_name||'—'}</td>
          <td>{a.visit_address}</td>
          <td><span className={`admin-status ${a.status}`}>{statusLabels[a.status]||a.status}</span>{a.status==='completed'&&sr&&<small>₹{sr.session_charge??'—'} · {billingLabels[sr.billing_status]||sr.billing_status}</small>}{(a.status==='cancelled'||a.status==='no_show')&&a.cancellation_reason&&<small>{a.cancellation_reason}</small>}</td>
          <td>{isOpenStatus(a.status)?<div className="appt-actions"><button type="button" className="admin-mini primary" disabled={!canCloseVisit(a)&&currentRole!=='admin'} title={!canCloseVisit(a)?'Admin override requires a reason.':''} onClick={()=>openComplete(a)}>Mark completed</button><details className="appt-more"><summary aria-label="More appointment actions">⋯</summary><div><button type="button" className="admin-mini" onClick={()=>openAppt(null,a)}>Edit</button>{a.status==='requested'&&<button type="button" className="admin-mini" onClick={()=>changeStatus(a,'confirmed')}>Confirm</button>}<button type="button" className="admin-mini danger" onClick={()=>changeStatus(a,'cancelled')}>Cancel</button><button type="button" className="admin-mini danger" disabled={!canCloseVisit(a)&&currentRole!=='admin'} title={!canCloseVisit(a)?'Admin override requires a reason.':''} onClick={()=>changeStatus(a,'no_show')}>No-show</button></div></details></div>:'—'}</td>
        </tr></Fragment>})}{!filteredAppts.length&&<tr><td colSpan="7" className="admin-empty">{dataBusy?'Loading visits…':'No visits here yet. Use Add appointment above to schedule a visit.'}</td></tr>}</tbody>
      </table></div>}

      {activeTab==='requests'&&<div className="admin-table-wrap"><table className="admin-table">
        <thead><tr><th>Name / phone</th><th>Area</th><th>Service</th><th>Preferred date</th><th>Received</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{reqRows.map(row=><tr key={row.id}>
          <td><strong>{row.patient_name}</strong><small className="nowrap">{displayPhone(row.phone)}{row.whatsapp_consent?' · WhatsApp OK':''}</small></td><td>{row.area}</td><td>{row.service}</td><td>{row.preferred_date||'—'}</td><td>{dateLabel(row.created_at)}</td>
          <td><span className={`admin-status ${row.status==='pending'?'requested':row.status==='contacted'?'s-scheduled':row.status==='confirmed'?'completed':'cancelled'}`}>{reqLabels[row.status]||row.status}</span></td>
          <td>{row.status==='pending'||row.status==='contacted'?<div className="appt-actions"><button type="button" className="admin-mini primary" onClick={()=>openForm(row)}>Register patient</button>{row.status==='pending'&&<button type="button" className="admin-mini" onClick={()=>updateStatus(row,'contacted')}>Mark contacted</button>}<button type="button" className="admin-mini danger" onClick={()=>{if(window.confirm('Dismiss this request?'))updateStatus(row,'cancelled')}}>Dismiss</button></div>:row.status==='confirmed'?'✓ In Patients':'—'}</td>
        </tr>)}{!reqRows.length&&<tr><td colSpan="7" className="admin-empty">{dataBusy?'Loading bookings…':reqFilter==='open'?'No bookings need action. New website requests appear here.':'Nothing here.'}</td></tr>}</tbody>
      </table></div>}

      {prof&&<div className="profile">
        <div className="no-print"><button type="button" className="admin-mini" onClick={()=>setProfileId(null)}>← All patients</button></div>
        <p className="print-only">MoveUp Physiotherapy — patient statement · printed {new Date().toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}</p>
        <div className="profile-card">
          <div className="profile-id"><h2>{prof.pt.full_name}</h2><span className={`admin-status s-${prof.stage}`}>{stageLabels[prof.stage]}</span></div>
          <p className="profile-meta">{displayPhone(prof.pt.phone)}{prof.pt.address?` · ${prof.pt.address}`:''}</p>
          <p className="profile-meta">Referral: {prof.pt.referral_source==='Other'?(prof.pt.referral_source_other||'Other'):(prof.pt.referral_source||'not recorded')}{prof.pt.referring_doctor?` (${prof.pt.referring_doctor})`:''} · Default fee {money(prof.pt.default_session_fee)} · Patient since {fmtDay(prof.pt.created_at)}{prof.pt.date_of_birth?` · Born ${new Date(prof.pt.date_of_birth).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}`:''}</p>
          {visitScheduleByPatient.get(prof.pt.id)&&<p className="profile-meta monthly-profile-meta">Monthly visits: {WeekdaySummary({weekdays:visitScheduleByPatient.get(prof.pt.id).weekdays})} · {String(visitScheduleByPatient.get(prof.pt.id).visit_time).slice(0,5)} · {visitScheduleByPatient.get(prof.pt.id).duration_minutes} min</p>}
          <div className="appt-actions no-print"><button type="button" className="admin-mini primary" onClick={()=>openMonthlySchedule(prof.pt.id)}>Monthly schedule</button><button type="button" className="admin-mini primary" onClick={()=>openPay(prof.pt.id)}>Record payment</button><button type="button" className="admin-mini" onClick={()=>openMsg(prof.pt,prof.stage==='scheduled'&&prof.next?'firstVisit':prof.stage==='inactive'?'followup':'thanks',prof.next)}>WhatsApp</button><button type="button" className="admin-mini" onClick={()=>openEdit(prof.pt)}>Edit</button><button type="button" className="admin-mini" onClick={()=>window.print()}><Printer size={14}/> Print statement</button></div>
        </div>
        {profileCalendar&&<section className="patient-calendar-card" aria-label="Monthly visit calendar">
          <div className="patient-calendar-heading">
            <div>
              <span className="patient-calendar-eyebrow">PATIENT ATTENDANCE</span>
              <h3>Monthly visit record</h3>
              <p>Completed and cancelled visits are recorded automatically from appointments.</p>
            </div>
            <div className="patient-calendar-nav" aria-label="Change calendar month">
              <button type="button" onClick={()=>setCalendarMonth(m=>new Date(m.getFullYear(),m.getMonth()-1,1))} aria-label="Previous month">‹</button>
              <strong>{profileCalendar.monthLabel}</strong>
              <button type="button" onClick={()=>setCalendarMonth(m=>new Date(m.getFullYear(),m.getMonth()+1,1))} aria-label="Next month">›</button>
            </div>
          </div>
          <div className="patient-calendar-stats">
            <div><strong>{profileCalendar.visitedDays}</strong><span>Days visited</span></div>
            
            <div><strong>{profileCalendar.completedSessions}</strong><span>Completed sessions</span></div>
            <div><strong>{money(profileCalendar.sessionCharges)}</strong><span>Session charges</span></div>
            <div><strong>{money(profileCalendar.paymentsReceived)}</strong><span>Payments received</span></div>
          </div>
          <div className="patient-calendar-legend">
            <span><i className="visit-dot"/> Visited</span>
            
            <span><i className="cancelled-dot"/> Cancelled / no-show</span>
            <span><i className="empty-dot"/> No visit recorded</span>
          </div>
          <div className="patient-calendar-grid patient-calendar-weekdays" aria-hidden="true">
            {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=><span key={day}>{day}</span>)}
          </div>
          <div className="patient-calendar-grid patient-calendar-days">
            {profileCalendar.cells.map(cell=>cell.empty
              ? <span key={cell.key} className="patient-calendar-blank" aria-hidden="true"/>
              : <span
                  key={cell.key}
                  className={`patient-calendar-day ${cell.status}${cell.isToday?' today':''}`}
                  aria-label={`${new Date(`${cell.dateKey}T00:00:00`).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'})}: ${cell.status==='visit'?'visited':cell.status==='cancelled'?'cancelled or no-show':'no visit recorded'}`}
                >
                  <span>{cell.day}</span>
                  {cell.visitCount>1&&<small>{cell.visitCount}</small>}
                </span>
            )}
          </div>
          <p className="patient-calendar-help">Green dates indicate completed visits. Red dates indicate appointments cancelled or marked no-show in the Appointments tab. Calendar dates are display-only; manage visit status from Appointments.</p>
        </section>}
        {canAccess('manage_clinical')?<ClinicalRecords patient={prof.pt} appointments={prof.myAppts} workspaceId={workspaceId} userId={session?.user?.id} role={currentRole}/>:<div className="admin-card"><p>Clinical-record access is disabled for your staff account. Ask an administrator to enable it.</p></div>}
        <div className="kpi-grid">{[['Visits completed',prof.done],['Upcoming visits',prof.upcoming],['Cancelled / no-show',prof.missed],['Total charged',money(prof.charged)],['Total paid',money(prof.paid)],[prof.due<0?'Advance paid':'Balance due',money(Math.abs(prof.due))]].map(([l,v])=><article key={l} className={`kpi${l==='Balance due'&&prof.due>0?' kpi-due':''}`}><small>{l}</small><strong>{v}</strong></article>)}</div>
        <h2 className="rep-h">Account statement</h2>
        <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Date</th><th>Details</th><th>Charged</th><th>Paid</th><th>Balance</th></tr></thead><tbody>{prof.events.map(e=><tr key={e.key}>
          <td>{fmtDay(e.date)}<small>{e.kind==='visit'?fmtClock(e.date):''}</small></td>
          <td>{e.kind==='visit'?<><strong>Visit</strong><small>{e.ap?.service_type||'Home visit'} · {staffById.get(e.sr.therapist_id)?.full_name||'—'}</small></>:e.kind==='package'?<><strong>Package purchase</strong><small>{e.pkg.package_name}</small></>:<><strong>Payment{e.pay.status!=='completed'?` (${e.pay.status==='refunded'?'refunded':'void'}, not counted)`:''}</strong><small>{methodLabels[e.pay.payment_method]||e.pay.payment_method}{e.pay.transaction_reference?` · ${e.pay.transaction_reference}`:''}</small></>}</td>
          <td>{e.kind==='visit'?(e.sr.billing_status==='package_covered'?'Package covered':e.sr.billing_status==='waived'?'Waived':money(e.charge)):e.kind==='package'?money(e.charge):'—'}</td>
          <td>{e.kind==='payment'?money(e.pay.amount):'—'}</td>
          <td><strong className={e.bal>0?'due':''}>{e.bal>0?money(e.bal):e.bal<0?`${money(-e.bal)} adv.`:'Settled'}</strong></td>
        </tr>)}{!prof.events.length&&<tr><td colSpan="5" className="admin-empty">No charges or payments yet.</td></tr>}</tbody></table></div>
        <h2 className="rep-h">All visits</h2>
        <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Date / time</th><th>Service</th><th>Therapist</th><th>Status</th><th>Charge</th><th className="no-print">Action</th></tr></thead><tbody>{prof.myAppts.map(a=>{ const sr=sessionByAppt.get(a.id); return <tr key={a.id}>
          <td>{fmtDay(a.scheduled_start)}<small>{fmtClock(a.scheduled_start)} – {fmtClock(a.scheduled_end)}</small></td>
          <td>{a.service_type}<small>{a.visit_address}</small></td>
          <td>{staffById.get(a.therapist_id)?.full_name||'—'}</td>
          <td><span className={`admin-status ${a.status}`}>{statusLabels[a.status]||a.status}</span>{(a.status==='cancelled'||a.status==='no_show')&&a.cancellation_reason&&<small>{a.cancellation_reason}</small>}</td>
          <td>{sr?(sr.billing_status==='waived'?'Waived':money(sr.session_charge)):'—'}</td>
          <td className="no-print">{isOpenStatus(a.status)?<div className="appt-actions"><button type="button" className="admin-mini primary" onClick={()=>openComplete(a)}>Mark completed</button><button type="button" className="admin-mini" onClick={()=>openAppt(null,a)}>Edit</button></div>:'—'}</td>
        </tr>})}{!prof.myAppts.length&&<tr><td colSpan="6" className="admin-empty">No visits yet. Add the appointment from the Bookings tab.</td></tr>}</tbody></table></div>
      </div>}

      {activeTab==='patients'&&canAccess('manage_patients')&&!prof&&<>
        <div className="admin-toolbar"><button type="button" className="admin-primary admin-add" onClick={()=>openForm(null)}><Plus size={16}/> Add patient</button></div>
        <div className="stage-bar" role="tablist" aria-label="Patient stage">
          <button type="button" className={stageFilter==='all'?'stage-chip on':'stage-chip'} onClick={()=>setStageFilter('all')}>All patients <b>{stageCounts.all}</b></button>
          <button type="button" className={stageFilter==='new_requests'?'stage-chip on':'stage-chip'} onClick={()=>setStageFilter('new_requests')}>New requests <b>{pendingCount}</b></button>
          {stageOrder.map(k=><button key={k} type="button" className={stageFilter===k?'stage-chip on':'stage-chip'} onClick={()=>setStageFilter(k)}>{stageLabels[k]} <b>{stageCounts[k]}</b></button>)}
        </div>
        {stageFilter==='new_requests'?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Name / phone</th><th>Area</th><th>Service</th><th>Preferred date</th><th>Received</th><th>Status</th><th>Action</th></tr></thead><tbody>{reqRows.map(row=><tr key={row.id}><td><strong>{row.patient_name}</strong><small className="nowrap">{displayPhone(row.phone)}{row.whatsapp_consent?' · WhatsApp OK':''}</small></td><td>{row.area||'—'}</td><td>{row.service||'—'}</td><td>{row.preferred_date||'—'}</td><td>{dateLabel(row.created_at)}</td><td><span className={`admin-status ${row.status==='pending'?'requested':row.status==='contacted'?'s-scheduled':row.status==='confirmed'?'completed':'cancelled'}`}>{reqLabels[row.status]||row.status}</span></td><td>{row.status==='pending'||row.status==='contacted'?<div className="appt-actions"><button type="button" className="admin-mini primary" onClick={()=>openForm(row)}>Register patient</button>{row.status==='pending'&&<button type="button" className="admin-mini" onClick={()=>updateStatus(row,'contacted')}>Mark contacted</button>}<button type="button" className="admin-mini danger" onClick={()=>{if(window.confirm('Dismiss this request?'))updateStatus(row,'cancelled')}}>Dismiss</button></div>:row.status==='confirmed'?'✓ In Patients':'—'}</td></tr>)}{!reqRows.length&&<tr><td colSpan="7" className="admin-empty">No new website requests.</td></tr>}</tbody></table></div>:TABLE}
      </>}


      {activeTab==='settings'&&currentRole==='admin'&&<section className="admin-card clinic-settings-card"><h2>Clinic identity and defaults</h2><p>These details belong to the signed-in workspace and are used in the dashboard and printable reports.</p><form onSubmit={saveClinicSettings}><div className="pf-grid">
        <label>Clinic / practice name<input required maxLength="120" value={settingsForm?.clinic_name||''} onChange={e=>setSettingsForm(v=>({...v,clinic_name:e.target.value}))}/></label>
        <label>Logo URL<input type="url" placeholder="https://…" value={settingsForm?.logo_url||''} onChange={e=>setSettingsForm(v=>({...v,logo_url:e.target.value}))}/></label>
        <label>Primary colour<input type="color" value={settingsForm?.primary_colour||'#173f38'} onChange={e=>setSettingsForm(v=>({...v,primary_colour:e.target.value}))}/></label>
        <label>Phone<input type="tel" value={settingsForm?.phone||''} onChange={e=>setSettingsForm(v=>({...v,phone:e.target.value}))}/></label>
        <label className="pf-wide">Clinic address<input value={settingsForm?.address||''} onChange={e=>setSettingsForm(v=>({...v,address:e.target.value}))}/></label>
        <label>Registration number<input value={settingsForm?.registration_number||''} onChange={e=>setSettingsForm(v=>({...v,registration_number:e.target.value}))}/></label>
        <label>Currency<select value={settingsForm?.currency_code||'INR'} onChange={e=>setSettingsForm(v=>({...v,currency_code:e.target.value}))}><option value="INR">INR — Indian Rupee</option><option value="USD">USD — US Dollar</option><option value="GBP">GBP — Pound Sterling</option><option value="AED">AED — UAE Dirham</option></select></label>
        <label>Timezone<select value={settingsForm?.timezone||'Asia/Kolkata'} onChange={e=>setSettingsForm(v=>({...v,timezone:e.target.value}))}><option value="Asia/Kolkata">India — Asia/Kolkata</option><option value="Asia/Dubai">UAE — Asia/Dubai</option><option value="Europe/London">UK — Europe/London</option><option value="America/New_York">US Eastern — America/New_York</option></select></label>
        <label>Default session fee<input type="number" min="0" step="0.01" value={settingsForm?.default_session_fee??0} onChange={e=>setSettingsForm(v=>({...v,default_session_fee:e.target.value}))}/></label>
        <label>Appointment slot length (minutes)<input type="number" min="10" max="240" step="5" value={settingsForm?.slot_length_minutes??60} onChange={e=>setSettingsForm(v=>({...v,slot_length_minutes:e.target.value}))}/></label>
        <label>Travel buffer (minutes)<input type="number" min="0" max="240" step="5" value={settingsForm?.travel_buffer_minutes??30} onChange={e=>setSettingsForm(v=>({...v,travel_buffer_minutes:e.target.value}))}/></label>
      </div>{settingsError&&<div className="admin-error">{settingsError}</div>}<div className="pf-actions"><button className="admin-primary" disabled={settingsBusy}>{settingsBusy?'Saving…':'Save clinic settings'}</button></div></form><p className="monthly-setup-note">Custom domains require a domain you control, DNS access and Cloudflare domain setup; this form does not connect a domain.</p></section>}

      {activeTab==='dashboard'&&<>
        {canAccess('manage_patients')&&<div className="stage-bar"><button type="button" className="stage-chip" onClick={()=>{setStageFilter('new_requests');goTab('patients')}}>New requests <b>{pendingCount}</b></button>{stageOrder.map(k=><button key={k} type="button" className="stage-chip" onClick={()=>{setStageFilter(k);goTab('patients')}}>{stageLabels[k]} <b>{stageCounts[k]}</b></button>)}</div>}
        {canAccess('manage_patients')&&birthdaysToday.length>0&&<div className="bday"><strong>🎂 Birthdays today</strong>{birthdaysToday.map(x=><span key={x.id}>{x.full_name} <button type="button" className="admin-mini primary" onClick={()=>openMsg(x,'birthday')}>Send wishes</button></span>)}</div>}
        {canViewReports?<>
          <div className="admin-toolbar"><select className="appt-filter first" value={dashPeriod} onChange={e=>setDashPeriod(e.target.value)} aria-label="Period">{Object.entries(periodOptions).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>
          <div className="kpi-grid">{[['New patients',dash.newPts],['Patients seen',dash.seen],['Visits completed',dash.visits],['Collected',money(dash.collected)],['Charged for visits',money(dash.charged)],['Outstanding (all time)',money(totalDue)],['Collected per patient seen',money(dash.avg)],['Cancelled / no-show',dash.missed]].map(([l,v])=><article key={l} className="kpi"><small>{l}</small><strong>{v}</strong></article>)}</div>
          <h2 className="rep-h">By referral source</h2>
          <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Source</th><th>New patients</th><th>Visits</th><th>Collected</th></tr></thead><tbody>{dash.ref.map(r=><tr key={r.k}><td><strong>{r.k}</strong></td><td>{r.newP}</td><td>{r.visits}</td><td>{money(r.collected)}</td></tr>)}{!dash.ref.length&&<tr><td colSpan="4" className="admin-empty">Nothing in this period yet.</td></tr>}</tbody></table></div>
          <h2 className="rep-h">By therapist</h2>
          <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Therapist</th><th>Visits</th><th>Charged</th></tr></thead><tbody>{dash.th.map(r=><tr key={r.k}><td><strong>{r.k}</strong></td><td>{r.visits}</td><td>{money(r.charged)}</td></tr>)}{!dash.th.length&&<tr><td colSpan="3" className="admin-empty">No completed visits in this period.</td></tr>}</tbody></table></div>
        </>:<section className="admin-card">
          <span className="admin-eyebrow">TEAM OVERVIEW</span><h2>Welcome to MoveUp</h2><p>Your dashboard shows operational information permitted by your account. Financial reports and business analytics are available only when an administrator grants report access.</p>
          <div className="kpi-grid">{canAccess('manage_patients')&&<article className="kpi"><small>Registered patients</small><strong>{patients.length}</strong></article>}{canAccess('manage_appointments')&&<article className="kpi"><small>Open appointments</small><strong>{openAppts}</strong></article>}{canAccess('manage_patients')&&<article className="kpi"><small>Pending requests</small><strong>{pendingCount}</strong></article>}{canAccess('manage_appointments')&&<article className="kpi"><small>Visits today</small><strong>{todayVisits.length}</strong></article>}</div>
        </section>}
      </>}

      {activeTab==='payments'&&payView==='balances'&&<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Patient</th><th>Charged</th><th>Paid</th><th>Balance due</th><th>Action</th></tr></thead><tbody>{balanceRows.map(x=><tr key={x.id}><td><button type="button" className="linklike" onClick={()=>openProfile(x.id)}>{x.full_name}</button><small className="nowrap">{displayPhone(x.phone)}</small></td><td>{money(x.charged)}</td><td>{money(x.paid)}</td><td><strong className={x.due>0?'due':''}>{x.due>0?money(x.due):x.due<0?`${money(-x.due)} advance`:'Settled'}</strong></td><td>{x.due>0?<button type="button" className="admin-mini primary" onClick={()=>openPay(x.id)}>Collect</button>:'—'}</td></tr>)}{!balanceRows.length&&<tr><td colSpan="5" className="admin-empty">Balances appear after a visit is completed or a payment is recorded.</td></tr>}</tbody></table></div>}

      {activeTab==='payments'&&payView==='payments'&&<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Date</th><th>Patient</th><th>Amount</th><th>Method</th><th>Reference</th><th>Status</th><th>Action</th></tr></thead><tbody>{paymentRows.map(x=><tr key={x.id}><td>{fmtDay(x.payment_date)}</td><td><strong>{patientById.get(x.patient_id)?.full_name||'—'}</strong></td><td>{money(x.amount)}</td><td>{methodLabels[x.payment_method]||x.payment_method}</td><td>{x.transaction_reference||'—'}</td><td><span className={`admin-status ${x.status==='completed'?'completed':'cancelled'}`}>{x.status==='completed'?'Received':x.status==='refunded'?'Refunded':'Void'}</span></td><td>{x.status==='completed'?<div className="appt-actions"><button type="button" className="admin-mini danger" onClick={()=>markPayment(x,'refunded')}>Refund</button><button type="button" className="admin-mini danger" onClick={()=>markPayment(x,'void')}>Void</button></div>:'—'}</td></tr>)}{!paymentRows.length&&<tr><td colSpan="7" className="admin-empty">No payments recorded yet.</td></tr>}</tbody></table></div>}

      {activeTab==='payments'&&payView==='daily'&&<section className="daily-close-sheet">
        <div className="daily-close-heading">
          <div><span className="admin-eyebrow">{clinicSettings?.clinic_name || 'Clinic'} · CASHBOOK</span><h2>Daily collections</h2><p>{new Date(`${dailyDate}T00:00:00`).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</p></div>
          <div className="daily-close-brand">{clinicSettings?.clinic_name || 'Clinic'}</div>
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

        {dailyRefundedRows.length>0&&<div className="daily-transactions"><div className="daily-section-title"><h3>Refunds paid out on this date</h3><span>{dailyRefundedRows.length} refunds · {money(dailyRefundedAmount)}</span></div><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Refund time</th><th>Patient</th><th>Amount</th><th>Reason</th><th>Recorded by</th></tr></thead><tbody>{dailyRefundedRows.map(x=><tr key={x.id}><td>{fmtClock(x.refunded_at)}</td><td>{patientById.get(x.patient_id)?.full_name||'—'}</td><td>{money(x.amount)}</td><td>{x.refund_reason||'—'}</td><td>{staffById.get(x.refunded_by)?.full_name||'—'}</td></tr>)}</tbody></table></div></div>}
        <div className="daily-close-total"><span>Successful receipts recorded on this date</span><strong>{money(dailyCollected)}</strong></div>
        <div className="daily-accounting-note"><strong>Accounting note:</strong> Payments received are based on payment date and include only entries currently marked “completed”. Session charges are based on completed visit date and include billed + unbilled visits; waived and package-covered visits are excluded from charges. These figures can differ when patients pay later or pay an advance. Refunded and void entries are shown separately. Refunds are listed by their recorded refund timestamp, not by the original payment date.</div>
        <div className="daily-print-footer"><span>Generated {new Date().toLocaleString('en-IN')}</span><span>{clinicSettings?.clinic_name || 'Clinic'}{clinicSettings?.address?` · ${clinicSettings.address}`:''}{clinicSettings?.phone?` · ${clinicSettings.phone}`:''}</span></div>
      </section>}

      {activeTab==='reports'&&canAccess('view_reports')&&<>
        <div className="admin-toolbar no-print"><span>Quick range</span>{[['today','Today'],['week','This week'],['month','This month'],['last','Last month'],['custom','Custom']].map(([value,label])=><button key={value} type="button" className="admin-mini" onClick={()=>applyReportRange(value)}>{label}</button>)}</div>
        {auditRows.length>0&&<><h2 className="rep-h">Recent audit history</h2><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>When</th><th>Record</th><th>Action</th><th>Reason</th><th>Changed by</th></tr></thead><tbody>{auditRows.slice(0,30).map(row=><tr key={row.id}><td>{new Date(row.created_at).toLocaleString('en-IN')}</td><td>{row.entity_type} · {String(row.entity_id||'').slice(0,8)}</td><td>{row.action}<small>Before: {row.before_data?JSON.stringify(row.before_data):'—'}</small><small>After: {row.after_data?JSON.stringify(row.after_data):'—'}</small></td><td>{row.reason||'—'}</td><td>{staffById.get(row.actor_user_id)?.full_name||'System / unavailable'}</td></tr>)}</tbody></table></div></>}
        <div className="admin-toolbar rep-filters no-print"><label>From<input type="date" value={rFrom} onChange={e=>setRFrom(e.target.value)}/></label><label>To<input type="date" value={rTo} onChange={e=>setRTo(e.target.value)}/></label><div className="report-patient-filter"><span>Patient</span><PatientSearchSelect patients={patients} value={rPatient} onChange={setRPatient} placeholder="All patients · search name or phone"/></div><label>Referring doctor<select value={rDoctor} onChange={e=>setRDoctor(e.target.value)}><option value="">All</option>{doctors.map(d=><option key={d}>{d}</option>)}</select></label><button type="button" className="admin-mini primary" onClick={()=>window.print()}><Printer size={14}/> Print</button><button type="button" className="admin-mini" onClick={exportCsv} disabled={!reportRows.length}><Download size={14}/> CSV</button></div>
        <div className="report-sheet">{clinicSettings?.logo_url&&<img className="report-clinic-logo" src={clinicSettings.logo_url} alt={`${clinicSettings.clinic_name} logo`}/>}<h2>{clinicSettings?.clinic_name || 'Clinic'} — visit statement</h2>{clinicSettings?.address&&<p>{clinicSettings.address}{clinicSettings?.phone?` · ${clinicSettings.phone}`:''}{clinicSettings?.registration_number?` · Reg. ${clinicSettings.registration_number}`:''}</p>}<p>{rFrom===rTo?fmtDay(`${rFrom}T00:00`):`${fmtDay(`${rFrom}T00:00`)} to ${fmtDay(`${rTo}T00:00`)}`}{rPatient&&` · ${patientById.get(rPatient)?.full_name}`}{rDoctor&&` · Referred by ${rDoctor}`}</p>
        <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Date</th><th>Patient</th><th>Service</th><th>Therapist</th><th>Charge</th></tr></thead><tbody>{reportRows.map(x=><tr key={x.id}><td>{fmtDay(x.session_date)}<small>{fmtClock(x.session_date)}</small></td><td><strong>{x.pt?.full_name||'—'}</strong></td><td>{x.ap?.service_type||'—'}</td><td>{staffById.get(x.therapist_id)?.full_name||'—'}</td><td>{x.billing_status==='waived'?'Waived':money(x.session_charge)}</td></tr>)}{!reportRows.length&&<tr><td colSpan="5" className="admin-empty">No completed visits in this range.</td></tr>}</tbody></table></div>
        <p className="rep-total"><strong>{reportRows.length}</strong> visits · Total charged <strong>{money(reportTotal)}</strong></p></div>
      </>}

    </main>

    {pForm&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)closeForm()}}><form className="pf-modal" onSubmit={savePatient}>
      <button type="button" className="pf-close" onClick={closeForm} aria-label="Close"><X size={18}/></button>
      <h2>{fromRequest?'Register patient from request':pForm.id?'Edit patient':'Add walk-in patient'}</h2>
      <p className="pf-sub">{fromRequest?'Details are copied from the request. Saving registers the patient and closes the request.':'All fields are required, except the doctor’s name when the source is not a doctor.'}</p>
      <div className="pf-grid">
        <label>Full name<input required value={pForm.full_name} onChange={e=>setF('full_name',e.target.value)} maxLength={100}/></label>
        <label>Phone number<input required type="tel" value={pForm.phone} onChange={e=>setF('phone',e.target.value)} maxLength={20}/></label>
        <label className="pf-wide">Home visit address<input required value={pForm.address} onChange={e=>setF('address',e.target.value)} placeholder="Full address or area"/></label>
        <label>How did they find MoveUp?<select required value={pForm.referral_source} onChange={e=>setF('referral_source',e.target.value)}><option value="">Choose one</option>{referralOptions.map(o=><option key={o}>{o}</option>)}</select></label>
        <label>Referring doctor<input required={pForm.referral_source==='Doctor'} value={pForm.referring_doctor} onChange={e=>setF('referring_doctor',e.target.value)} placeholder={pForm.referral_source==='Doctor'?'Doctor’s name':'If any'}/></label>
        {pForm.referral_source==='Other'&&<label className="pf-wide">Describe the referral source<input value={pForm.referral_source_other} onChange={e=>setF('referral_source_other',e.target.value)}/></label>}
        <label>Default session fee (₹)<input required type="number" min="0" step="1" inputMode="numeric" value={pForm.default_session_fee} onChange={e=>setF('default_session_fee',e.target.value)} placeholder="e.g. 800"/></label>
        <label>Date of birth (optional)<input type="date" max={todayStr()} value={pForm.date_of_birth} onChange={e=>setF('date_of_birth',e.target.value)}/></label>
      </div>
      {!pForm.id&&<section className="monthly-setup-panel">
        <label className="monthly-setup-toggle">
          <input type="checkbox" checked={!!pForm.scheduleEnabled} onChange={e=>setF('scheduleEnabled',e.target.checked)}/>
          <span><strong>Create appointments for the rest of this month</strong><small>Choose the regular weekdays and time once. MoveUp will add visits through {monthLabel(currentMonthValue())}.</small></span>
        </label>
        {pForm.scheduleEnabled&&<div className="monthly-setup-fields">
          <div className="monthly-field wide"><span>Repeat every week on</span><WeekdayPicker value={pForm.scheduleWeekdays} onChange={value=>setF('scheduleWeekdays',value)}/></div>
          <label>First appointment date<input type="date" min={todayStr()} max={monthEndInput(currentMonthValue())} value={pForm.scheduleStartDate} onChange={e=>setF('scheduleStartDate',e.target.value)}/></label>
          <label>Appointment time<input type="time" value={pForm.scheduleTime} onChange={e=>setF('scheduleTime',e.target.value)}/></label>
          <label>Visit duration<select value={pForm.scheduleDuration} onChange={e=>setF('scheduleDuration',e.target.value)}>{durationOptions.map(m=><option key={m} value={m}>{m} minutes</option>)}</select></label>
          <label>Physiotherapist<select value={pForm.scheduleTherapistId} onChange={e=>setF('scheduleTherapistId',e.target.value)}>{teamOptions.map(x=><option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
          <label className="wide">Service<select value={pForm.scheduleServiceType} onChange={e=>setF('scheduleServiceType',e.target.value)}>{serviceOptions.map(o=><option key={o}>{o}</option>)}</select></label>
          <p className="monthly-setup-note">Appointments begin on the chosen date and run through the last day of this month. Dates before today, existing appointments and patient leave days are skipped.</p>
        </div>}
      </section>}
      {pError&&<div className="admin-error"><AlertCircle size={16}/>{pError}</div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={closeForm}>Cancel</button><button className="admin-primary" disabled={pBusy}>{pBusy?'Saving…':'Save patient'}</button></div>
    </form></div>}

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
            service_type:saved?.service_type||current.service_type,
            visit_address:saved?.visit_address||pt?.address||'',
            starts_on:(saved?.starts_on && saved.starts_on>=todayStr()) ? saved.starts_on : todayStr()
          }))
        }}/></div>
        <div className="monthly-field pf-wide"><span>Repeat every week on</span><WeekdayPicker value={monthlyForm.weekdays} onChange={value=>setMonthlyForm(current=>({...current,weekdays:value}))}/></div>
        <label>Generate month<input type="month" min={currentMonthValue()} value={monthlyForm.month} onChange={e=>setMonthlyForm(current=>({...current,month:e.target.value}))}/></label>
        <label>First appointment date<input required type="date" min={todayStr()} max={monthEndInput(monthlyForm.month)} value={monthlyForm.starts_on} onChange={e=>setMonthlyForm(current=>({...current,starts_on:e.target.value}))}/></label>
        <label>Appointment time<input required type="time" value={monthlyForm.visit_time} onChange={e=>setMonthlyForm(current=>({...current,visit_time:e.target.value}))}/></label>
        <label>Visit duration<select value={monthlyForm.duration_minutes} onChange={e=>setMonthlyForm(current=>({...current,duration_minutes:e.target.value}))}>{durationOptions.map(m=><option key={m} value={m}>{m} minutes</option>)}</select></label>
        <label>Physiotherapist<select value={monthlyForm.therapist_id} onChange={e=>setMonthlyForm(current=>({...current,therapist_id:e.target.value}))}>{teamOptions.map(x=><option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
        <label className="pf-wide">Service<select value={monthlyForm.service_type} onChange={e=>setMonthlyForm(current=>({...current,service_type:e.target.value}))}>{serviceOptions.map(o=><option key={o}>{o}</option>)}</select></label>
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
        <div className="pf-wide pf-search-field"><span>Patient</span><PatientSearchSelect patients={patients} value={aForm.patient_id} onChange={value=>setA('patient_id',value)} disabled={!!aForm.id}/></div>
        <label>Date<input required type="date" value={aForm.date} onChange={e=>setA('date',e.target.value)}/></label>
        <label>Start time<input required type="time" value={aForm.time} onChange={e=>setA('time',e.target.value)}/></label>
        <label>Length<select value={aForm.duration} onChange={e=>setA('duration',e.target.value)}>{durationOptions.map(m=><option key={m} value={m}>{m} minutes</option>)}</select></label>
        <label>Therapist<select value={aForm.therapist_id} onChange={e=>setA('therapist_id',e.target.value)}>{teamOptions.map(x=><option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
        <label className="pf-wide">Service<select required value={aForm.service_type} onChange={e=>setA('service_type',e.target.value)}><option value="">Choose a service</option>{serviceOptions.map(o=><option key={o}>{o}</option>)}</select></label>
        <label className="pf-wide">Visit address<input required value={aForm.visit_address} onChange={e=>setA('visit_address',e.target.value)} placeholder="Where the visit will take place"/></label>
      </div>
      {aError&&<div className="admin-error"><AlertCircle size={16}/>{aError}</div>}
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={closeAppt}>Cancel</button><button className="admin-primary" disabled={aBusy}>{aBusy?'Saving…':'Save visit'}</button></div>
    </form></div>}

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
      <div className="pf-actions">{payForm.afterCompletion?<button type="button" className="pf-cancel" disabled={payBusy} onClick={()=>{setPayForm(null);setNotice('Visit completed. Payment marked as Pay later; it remains in the patient balance.')}}>Pay later</button>:<button type="button" className="pf-cancel" onClick={()=>!payBusy&&setPayForm(null)}>Cancel</button>}<button className="admin-primary" disabled={payBusy}>{payBusy?'Saving…':'Save payment'}</button></div>
    </form></div>}
    {msg&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setMsg(null)}}><div className="pf-modal">
      <button type="button" className="pf-close" onClick={()=>setMsg(null)} aria-label="Close"><X size={18}/></button>
      <h2>WhatsApp message</h2><p className="pf-sub">To {msg.pt.full_name} · {msg.pt.phone}</p>
      <div className="pf-grid">
        <label>Message<select value={msg.kind} onChange={e=>setMsgField('kind',e.target.value)}>{Object.entries(waTemplates).filter(([k])=>k!=='firstVisit'||msg.appointment).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}</select></label>
        <label>Language<select value={msg.lang} onChange={e=>setMsgField('lang',e.target.value)}>{Object.entries(langLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="pf-wide">Text (you can edit it)<textarea rows={6} value={msg.text} onChange={e=>setMsgField('text',e.target.value)}/></label>
      </div>
      <p className="pf-sub">This opens WhatsApp with the text ready. You press Send. Only message patients who agreed to WhatsApp contact.</p>
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={()=>setMsg(null)}>Close</button><a className="admin-primary pf-link" href={waLink(msg.pt.phone,msg.text)} target="_blank" rel="noreferrer">Open WhatsApp</a></div>
    </div></div>}
  </div>
}
