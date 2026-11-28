import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, CalendarDays, ClipboardList, LogOut, RefreshCw, Search, Users, X, CheckCircle2, Clock3, AlertCircle, Plus } from 'lucide-react'
import { supabase } from './lib/supabase'
import moveupLogo from './moveup-logo.png'
import './admin-patients.css'

const blankPatient = { full_name: '', phone: '', address: '', referral_source: '', referral_source_other: '', referring_doctor: '', default_session_fee: '' }
const referralOptions = ['Doctor', 'Friend or family', 'Google / online', 'Social media', 'Walk-in', 'Other']

const dateLabel = value => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'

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
  const [dataBusy, setDataBusy] = useState(false)
  const [requests, setRequests] = useState([])
  const [patients, setPatients] = useState([])
  const [activeTab, setActiveTab] = useState('requests')
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')
  const [pForm, setPForm] = useState(null)
  const [pBusy, setPBusy] = useState(false)
  const [pError, setPError] = useState('')
  const [fromRequest, setFromRequest] = useState(null)
  const [dupAck, setDupAck] = useState(false)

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
      setSession(next); setAdminVerified(false)
    }) || { data: { subscription: null } }
    return () => { alive = false; listener?.subscription?.unsubscribe() }
  }, [])

  const loadData = useCallback(async () => {
    if (!supabase || !session) return
    setDataBusy(true); setNotice('')
    try {
      const [{ data: bookingData, error: bookingError }, { data: patientData, error: patientError }] = await Promise.all([
        supabase.from('booking_requests').select('*').order('created_at', { ascending: false }).limit(200),
        supabase.from('patients').select('*').order('created_at', { ascending: false }).limit(500)
      ])
      if (bookingError) throw bookingError
      setRequests(bookingData || [])
      if (patientError) {
        // Patient schema access is independently surfaced; booking requests remain usable.
        setPatients([])
        setNotice(`Booking requests loaded. Patient list is unavailable: ${patientError.message}`)
      } else setPatients(patientData || [])
    } catch (error) {
      setNotice(error.message || 'Could not load dashboard data.')
    } finally { setDataBusy(false) }
  }, [session])

  useEffect(() => {
    if (!session || !supabase) return
    let alive = true
    supabase.from('profiles').select('role, full_name').eq('id', session.user.id).maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return
        if (error) { setAuthError(error.message); setAdminVerified(false); return }
        if (data?.role === 'admin') { setAdminVerified(true); setAuthError('') }
        else { setAdminVerified(false); setAuthError('This account does not have administrator access. Contact the system owner.') }
      })
    return () => { alive = false }
  }, [session])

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
    setSession(null); setAdminVerified(false); setRequests([]); setPatients([])
  }

  async function updateStatus(row, status) {
    setNotice('')
    const { error } = await supabase.from('booking_requests').update({ status }).eq('id', row.id)
    if (error) { setNotice(`Could not update request: ${error.message}`); return }
    setRequests(current => current.map(item => item.id === row.id ? { ...item, status } : item))
  }


  function openForm(row) {
    setPForm(row ? { ...blankPatient, full_name: row.patient_name || '', phone: row.phone || '', address: row.area || '' } : { ...blankPatient })
    setFromRequest(row || null); setPError(''); setDupAck(false)
  }
  function closeForm() { if (!pBusy) setPForm(null) }
  function setF(key, value) { setPForm(p => ({ ...p, [key]: value })); setDupAck(false) }

  async function savePatient(e) {
    e.preventDefault(); setPError('')
    const f = pForm
    const name = f.full_name.trim(), phone = f.phone.trim()
    if (name.length < 2) { setPError('Enter the patient’s full name.'); return }
    if (phone.length < 7 || phone.length > 20) { setPError('Enter a valid phone number.'); return }
    const fee = f.default_session_fee === '' ? null : Number(f.default_session_fee)
    if (fee !== null && (!Number.isFinite(fee) || fee < 0)) { setPError('Session fee must be a number, 0 or more.'); return }
    if (f.referral_source === 'Other' && !f.referral_source_other.trim()) { setPError('Describe the referral source for “Other”.'); return }
    const digits = phone.replace(/\D/g, '')
    const dup = patients.find(p => (p.phone || '').replace(/\D/g, '') === digits)
    if (dup && !dupAck) { setPError(`A patient with this phone already exists: ${dup.full_name}. Press Save patient again to add anyway (for example, family sharing a number).`); setDupAck(true); return }
    setPBusy(true)
    try {
      const { error } = await supabase.from('patients').insert({
        full_name: name, phone, address: f.address.trim() || null,
        referral_source: f.referral_source || null,
        referral_source_other: f.referral_source === 'Other' ? f.referral_source_other.trim() : null,
        referring_doctor: f.referring_doctor.trim() || null,
        default_session_fee: fee, created_by: session.user.id
      })
      if (error) throw error
      if (fromRequest) await supabase.from('booking_requests').update({ status: 'confirmed' }).eq('id', fromRequest.id)
      setPForm(null); setActiveTab('patients'); setSearch('')
      await loadData()
      setNotice(`Patient “${name}” saved.`)
    } catch (error) { setPError(error.message || 'Could not save the patient.') }
    finally { setPBusy(false) }
  }

  const filteredRequests = useMemo(() => requests.filter(row => [row.patient_name, row.phone, row.area, row.service, row.status].join(' ').toLowerCase().includes(search.toLowerCase())), [requests, search])
  const filteredPatients = useMemo(() => patients.filter(row => [row.full_name, row.phone, row.address, row.referring_doctor].join(' ').toLowerCase().includes(search.toLowerCase())), [patients, search])
  const pendingCount = requests.filter(r => (r.status || '').toLowerCase() === 'pending').length

  if (!supabase) return <div className="admin-shell"><div className="admin-card"><img src={moveupLogo} alt="MoveUp Physiotherapy"/><h1>Admin service unavailable</h1><p>Supabase configuration is missing. Please check the website environment variables.</p><a href="/">Return to website</a></div></div>
  if (!authReady) return <div className="admin-shell"><div className="admin-card">Loading secure sign-in…</div></div>
  if (recoveryMode) return <div className="admin-shell"><form className="admin-login admin-card" onSubmit={saveNewPassword}><img src={moveupLogo} alt="MoveUp Physiotherapy"/><span className="admin-eyebrow">ACCOUNT RECOVERY</span><h1>Set a new password</h1><p>Choose a new password for your MoveUp administrator account.</p><label>New password<input type="password" autoComplete="new-password" minLength={8} required value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="At least 8 characters"/></label><label>Confirm new password<input type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Enter it again"/></label>{recoveryError&&<div className="admin-error"><AlertCircle size={16}/>{recoveryError}</div>}<button className="admin-primary" disabled={authBusy}>{authBusy?'Updating…':'Update password'}</button></form></div>
  if (!session) return <div className="admin-shell"><form className="admin-login admin-card" onSubmit={resetMode ? sendPasswordReset : signIn}><img src={moveupLogo} alt="MoveUp Physiotherapy"/><span className="admin-eyebrow">PRIVATE MANAGEMENT PORTAL</span><h1>{resetMode ? 'Reset your password' : 'Admin sign in'}</h1><p>{resetMode ? 'Enter your administrator email address. We will email a secure password reset link.' : 'Sign in with your MoveUp administrator account.'}</p><label>Email address<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label>{!resetMode&&<label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Your password"/></label>}{authError&&<div className="admin-error"><AlertCircle size={16}/>{authError}</div>}{resetMessage&&<div className="admin-success">{resetMessage}</div>}<button className="admin-primary" disabled={authBusy}>{authBusy ? 'Please wait…' : resetMode ? 'Send reset link' : 'Sign in securely'}</button><button type="button" className="admin-text-button" onClick={()=>{setResetMode(v=>!v);setAuthError('');setResetMessage('')}}>{resetMode ? '← Back to sign in' : 'Forgot your password?'}</button><a className="admin-back" href="/">← Back to public website</a></form></div>
  if (!adminVerified) return <div className="admin-shell"><div className="admin-card"><img src={moveupLogo} alt="MoveUp Physiotherapy"/><h1>Checking administrator access…</h1>{authError&&<div className="admin-error">{authError}</div>}<button className="admin-primary" onClick={signOut}>Sign out</button></div></div>

  return <div className="admin-app"><aside className="admin-sidebar"><img src={moveupLogo} alt="MoveUp Physiotherapy"/><span className="admin-eyebrow">MANAGEMENT</span><button className={activeTab==='requests'?'selected':''} onClick={()=>{setActiveTab('requests');setSearch('')}}><ClipboardList size={18}/> Booking requests <b>{pendingCount}</b></button><button className={activeTab==='patients'?'selected':''} onClick={()=>{setActiveTab('patients');setSearch('')}}><Users size={18}/> Patients <b>{patients.length}</b></button><a href="/">View public website ↗</a><button className="admin-logout" onClick={signOut}><LogOut size={17}/> Sign out</button></aside><main className="admin-main"><header className="admin-top"><div><span className="admin-eyebrow">MOVEUP PHYSIOTHERAPY</span><h1>{activeTab==='requests'?'Booking requests':'Patients'}</h1><p>Private administrator workspace</p></div><button className="admin-refresh" onClick={loadData} disabled={dataBusy}><RefreshCw size={16} className={dataBusy?'spin':''}/> Refresh</button></header><section className="admin-stats"><article><span><ClipboardList/></span><div><small>Total requests</small><strong>{requests.length}</strong></div></article><article><span><Clock3/></span><div><small>Pending requests</small><strong>{pendingCount}</strong></div></article><article><span><Users/></span><div><small>Registered patients</small><strong>{patients.length}</strong></div></article></section>{notice&&<div className={notice.startsWith('Patient “')?'admin-notice ok':'admin-notice'}>{notice.startsWith('Patient “')?<CheckCircle2 size={16}/>:<AlertCircle size={16}/>}{notice}</div>}<div className="admin-toolbar"><div className="admin-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={activeTab==='requests'?'Search name, phone, area or service':'Search patients'}/></div><span>{activeTab==='requests'?filteredRequests.length:filteredPatients.length} records</span>{activeTab==='patients'&&<button type="button" className="admin-primary admin-add" onClick={()=>openForm(null)}><Plus size={16}/> Add patient</button>}</div>{activeTab==='requests'?<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Patient / contact</th><th>Area</th><th>Service</th><th>Preferred date</th><th>Received</th><th>Status</th><th>Action</th></tr></thead><tbody>{filteredRequests.map(row=><tr key={row.id}><td><strong>{row.patient_name}</strong><small>{row.phone}</small></td><td>{row.area}</td><td>{row.service}</td><td>{row.preferred_date||'—'}</td><td>{dateLabel(row.created_at)}</td><td><span className={`admin-status ${(row.status||'pending').toLowerCase()}`}>{row.status||'pending'}</span></td><td><select value={row.status||'pending'} onChange={e=>updateStatus(row,e.target.value)} aria-label={`Update status for ${row.patient_name}`}><option value="pending">Pending</option><option value="contacted">Contacted</option><option value="confirmed">Confirmed</option><option value="cancelled">Cancelled</option></select> <button type="button" className="admin-mini" onClick={()=>openForm(row)}>Add as patient</button></td></tr>)}{!filteredRequests.length&&<tr><td colSpan="7" className="admin-empty">{dataBusy?'Loading requests…':'No booking requests found.'}</td></tr>}</tbody></table></div>:<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Patient</th><th>Phone</th><th>Address</th><th>Referral</th><th>Referring doctor</th><th>Default fee (₹)</th></tr></thead><tbody>{filteredPatients.map(row=><tr key={row.id}><td><strong>{row.full_name||'—'}</strong></td><td>{row.phone||'—'}</td><td>{row.address||'—'}</td><td>{row.referral_source==='Other'?(row.referral_source_other||'Other'):(row.referral_source||'—')}</td><td>{row.referring_doctor||'—'}</td><td>{row.default_session_fee??'—'}</td></tr>)}{!filteredPatients.length&&<tr><td colSpan="6" className="admin-empty">{dataBusy?'Loading patients…':'No patient records found or patient table is unavailable.'}</td></tr>}</tbody></table></div>}<p className="admin-footnote"><CheckCircle2 size={15}/> Signed in as {session.user.email}. Patient information is visible only to authorised administrators.</p></main><>{pForm&&<div className="pf-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)closeForm()}}><form className="pf-modal" onSubmit={savePatient}><button type="button" className="pf-close" onClick={closeForm} aria-label="Close"><X size={18}/></button><h2>{fromRequest?'Add booking request as patient':'Add patient'}</h2><p className="pf-sub">{fromRequest?'Details are copied from the request. Saving marks the request as confirmed.':'Fill in what you know. Only name and phone are required.'}</p><div className="pf-grid"><label>Full name<input required value={pForm.full_name} onChange={e=>setF('full_name',e.target.value)} maxLength={100}/></label><label>Phone number<input required type="tel" value={pForm.phone} onChange={e=>setF('phone',e.target.value)} maxLength={20}/></label><label className="pf-wide">Home visit address<input value={pForm.address} onChange={e=>setF('address',e.target.value)} placeholder="Full address or area"/></label><label>How did they find MoveUp?<select value={pForm.referral_source} onChange={e=>setF('referral_source',e.target.value)}><option value="">Not recorded</option>{referralOptions.map(o=><option key={o}>{o}</option>)}</select></label><label>Referring doctor<input value={pForm.referring_doctor} onChange={e=>setF('referring_doctor',e.target.value)} placeholder="If any"/></label>{pForm.referral_source==='Other'&&<label className="pf-wide">Describe the referral source<input value={pForm.referral_source_other} onChange={e=>setF('referral_source_other',e.target.value)}/></label>}<label>Default session fee (₹)<input type="number" min="0" step="1" inputMode="numeric" value={pForm.default_session_fee} onChange={e=>setF('default_session_fee',e.target.value)} placeholder="e.g. 800"/></label></div>{pError&&<div className="admin-error"><AlertCircle size={16}/>{pError}</div>}<div className="pf-actions"><button type="button" className="pf-cancel" onClick={closeForm}>Cancel</button><button className="admin-primary" disabled={pBusy}>{pBusy?'Saving…':'Save patient'}</button></div></form></div>}</></div>
}
