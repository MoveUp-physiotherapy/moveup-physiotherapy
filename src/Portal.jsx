import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, ChevronRight, ClipboardList, Eye, EyeOff, House, LayoutDashboard, Stethoscope } from 'lucide-react'
import AdminDashboard from './AdminDashboard'
import ReceptionDesk from './ReceptionDesk'
import TherapistDesk from './TherapistDesk'
import { supabase } from './lib/supabase'
import { useLook } from './lib/look'
import { roleLabels, roleNotes } from './lib/roles'
import moveupLogo from './moveup-logo.png'
import './roles.css'
import './activity.css'

const OWNER = 'owner'
const viewInfo = {
  [OWNER]: { label: 'Clinic owner', note: 'Dashboard, payments, reports and team.', Icon: LayoutDashboard },
  receptionist: { label: roleLabels.receptionist, note: roleNotes.receptionist, Icon: ClipboardList },
  clinical_therapist: { label: roleLabels.clinical_therapist, note: roleNotes.clinical_therapist, Icon: Stethoscope },
  visiting_therapist: { label: roleLabels.visiting_therapist, note: roleNotes.visiting_therapist, Icon: House }
}
// Kept for this browser tab only, so that a refresh does not ask again.
const VIEW_KEY = 'moveup-role'
const readView = () => { try { return sessionStorage.getItem(VIEW_KEY) } catch { return null } }
const storeView = view => { try { view ? sessionStorage.setItem(VIEW_KEY, view) : sessionStorage.removeItem(VIEW_KEY) } catch { /* storage blocked: the role is asked again after a refresh */ } }

// Blue design: the sessions of one course. Done, now, and still to come.
function CourseArt() {
  return <svg viewBox="0 0 540 350" preserveAspectRatio="xMidYMid meet">{Array.from({ length: 12 }, (_, i) => { const h = [104, 138, 172, 203, 233, 260, 284, 305, 322, 335, 343, 348][i]; return <rect key={i} className={i < 8 ? 'is-done' : i === 8 ? 'is-now' : ''} x={i * 46} y={350 - h} width="34" height={h} rx="17"/> })}</svg>
}
// Green design. Drawn for MoveUp: a joint moving through its range, measured on a goniometer scale.
function SignInArt() {
  const look = useLook()
  return <div className="signin-art" aria-hidden="true">{look === 'blue' ? <CourseArt/> : <svg viewBox="0 0 600 600" preserveAspectRatio="xMidYMid meet">
    {Array.from({ length: 61 }, (_, i) => { const a = Math.PI * (1.08 + i * 0.0145), long = i % 10 === 0, r = long ? 372 : 392; return <line key={i} className={i <= 44 ? 'is-done' : ''} x1={300 + Math.cos(a) * r} y1={470 + Math.sin(a) * r} x2={300 + Math.cos(a) * 416} y2={470 + Math.sin(a) * 416}/> })}
    <path className="art-limb" d="M300 470 L46 398"/><path className="art-limb is-ghost" d="M300 470 L176 250"/><path className="art-limb is-ghost" d="M300 470 L290 218"/><path className="art-limb is-now" d="M300 470 L446 240"/>
    <circle className="art-joint" cx="300" cy="470" r="34"/><circle className="art-joint-in" cx="300" cy="470" r="12"/>
  </svg>}<p>Today’s visits, patients and payments of your clinic, in one place.</p></div>
}
function Card({ children, onSubmit, className = '' }) {
  const Tag = onSubmit ? 'form' : 'div'
  return <div className="admin-shell"><SignInArt/><Tag className={`admin-card ${onSubmit ? 'admin-login' : ''} ${className}`} onSubmit={onSubmit}><img src={moveupLogo} alt="MoveUp Physiotherapy"/>{children}</Tag></div>
}
const ErrorLine = ({ children }) => children ? <div className="admin-error" role="alert"><AlertCircle size={16}/>{children}</div> : null

function NewPasswordForm({ eyebrow, title, intro, onSaved, onSignOut }) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault(); setError('')
    if (password.length < 8) { setError('Use a password with at least 8 characters.'); return }
    if (password !== repeat) { setError('The passwords do not match.'); return }
    setBusy(true)
    try {
      const { error: failed } = await supabase.auth.updateUser({ password })
      if (failed) throw failed
      await onSaved()
    } catch (failed) { setError(failed.message || 'Could not update the password.') }
    finally { setBusy(false) }
  }
  return <Card onSubmit={save}>
    <span className="admin-eyebrow">{eyebrow}</span><h1>{title}</h1><p>{intro}</p>
    <PasswordField label="New password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 8 characters"/>
    <PasswordField label="Confirm new password" autoComplete="new-password" minLength={8} required value={repeat} onChange={e => setRepeat(e.target.value)} placeholder="Enter it again"/>
    <ErrorLine>{error}</ErrorLine>
    <button className="admin-primary" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
    {onSignOut && <button type="button" className="admin-text-button" onClick={onSignOut}>Sign out</button>}
  </Card>
}

function PasswordField({ label, ...input }) {
  const [shown, setShown] = useState(false)
  return <label>{label}<span className="password-field"><input type={shown ? 'text' : 'password'} aria-label={label} {...input}/>
    <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>{shown ? <EyeOff size={20}/> : <Eye size={20}/>}</button></span></label>
}

function SignIn({ message }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [resetMode, setResetMode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(message)
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(''); setSent('')
    try {
      const { error: failed } = resetMode
        ? await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/#admin` })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (failed) throw failed
      if (resetMode) setSent('If this email has an account, a password reset link has been sent. Check your inbox and spam folder.')
    } catch (failed) { setError(failed.message || 'Unable to sign in.') }
    finally { setBusy(false) }
  }
  return <Card onSubmit={submit}>
    <span className="admin-eyebrow">PRIVATE MANAGEMENT PORTAL</span>
    <h1>{resetMode ? 'Reset your password' : 'MoveUp workspace sign in'}</h1>
    <p>{resetMode ? 'Enter your account email address. We will email a secure password reset link. Staff can also ask the clinic owner for a new temporary password.' : 'Clinic owners, reception and therapists all sign in here.'}</p>
    <label>Email address<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com"/></label>
    {!resetMode && <PasswordField label="Password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password"/>}
    <ErrorLine>{error}</ErrorLine>
    {sent && <div className="admin-success">{sent}</div>}
    <button className="admin-primary" disabled={busy}>{busy ? 'Please wait…' : resetMode ? 'Send reset link' : 'Sign in securely'}</button>
    <button type="button" className="admin-text-button" onClick={() => { setResetMode(v => !v); setError(''); setSent('') }}>{resetMode ? '← Back to sign in' : 'Forgot your password?'}</button>
    <p className="admin-back"><a href="#privacy">Privacy policy</a> · <a href="#terms">Terms of use</a></p>
  </Card>
}

export default function Portal() {
  const [session, setSession] = useState(null)
  const [ready, setReady] = useState(false)
  const [recovery, setRecovery] = useState(false)
  const [message, setMessage] = useState('')
  const [access, setAccess] = useState(null)
  const [accessError, setAccessError] = useState('')
  const [view, setView] = useState(readView)
  const userId = session?.user?.id

  useEffect(() => {
    if (!supabase) return
    let alive = true
    supabase.auth.getSession().then(({ data }) => { if (alive) { setSession(data.session); setReady(true) } })
      .catch(() => { if (alive) setReady(true) })
    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      setSession(next)
    })
    return () => { alive = false; listener.subscription.unsubscribe() }
  }, [])

  const loadAccess = useCallback(async () => {
    setAccessError('')
    const { data, error } = await supabase.rpc('my_access')
    if (error) { setAccessError(`Could not check your access: ${error.message}`); return }
    if (!data) { setAccess(null); setAccessError('This account does not have active staff access. Please contact the clinic owner.'); return }
    setAccess(data)
  }, [])
  // Depends on the person, not the session, because the session object also changes on every token refresh.
  useEffect(() => { setAccess(null); if (userId) loadAccess() }, [userId, loadAccess])

  const chooseView = next => { storeView(next); setView(next) }
  const signOut = async () => { chooseView(null); setMessage(''); await supabase.auth.signOut(); setSession(null) }

  if (!supabase) return <Card><h1>Sign-in is not available</h1><p>The database settings are missing from this version of the app.</p></Card>
  if (!ready) return <Card>Loading secure sign-in…</Card>
  if (recovery) return <NewPasswordForm eyebrow="ACCOUNT RECOVERY" title="Set a new password" intro="Choose a new password for your MoveUp workspace account."
    onSaved={async () => { await signOut(); setRecovery(false); setMessage('Password updated. Sign in with your new password.') }}/>
  if (!session) return <SignIn key={message} message={message}/>
  if (!access) return <Card><h1>{accessError ? 'No access yet' : 'Checking your access…'}</h1><ErrorLine>{accessError}</ErrorLine>
    {accessError && <button className="admin-primary" onClick={loadAccess}>Try again</button>}
    <button type="button" className="admin-text-button" onClick={signOut}>Sign out</button></Card>
  if (access.must_change_password) return <NewPasswordForm eyebrow="FIRST SIGN-IN" title="Set your own password" onSignOut={signOut} onSaved={loadAccess}
    intro={`Welcome, ${access.name}. You signed in with a temporary password. Choose your own password to continue.`}/>

  const views = [...(access.is_owner ? [OWNER] : []), ...access.roles.map(x => x.role)]
  const current = views.length === 1 ? views[0] : views.includes(view) ? view : null
  if (!views.length) return <Card><h1>No role yet</h1><p>The clinic owner has not given you a role. Please contact them.</p><button className="admin-primary" onClick={loadAccess}>Try again</button><button type="button" className="admin-text-button" onClick={signOut}>Sign out</button></Card>
  if (!current) return <Card className="role-card">
    <span className="admin-eyebrow">{access.clinic_name}</span><h1>Welcome back, {access.name}</h1><p>Choose how you want to continue.</p>
    <div className="role-list">{views.map(key => { const { label, note, Icon } = viewInfo[key]; return <button key={key} type="button" className="role-choice" onClick={() => chooseView(key)}>
      <span className="role-choice-icon"><Icon size={22}/></span><span><strong>{label}</strong><small>{note}</small></span><ChevronRight size={20}/>
    </button> })}</div>
    <button type="button" className="admin-text-button" onClick={signOut}>Sign out</button>
  </Card>

  const role = access.roles.find(x => x.role === current)
  const shared = { access, onSignOut: signOut, onSwitchRole: views.length > 1 ? () => chooseView(null) : null }
  if (current === OWNER) return <AdminDashboard session={session} {...shared}/>
  const staff = { ...shared, role: current, permissions: new Set(role.permissions), reloadAccess: loadAccess }
  // The key makes a full reset on a role change, so nothing from one role stays on screen in the other.
  return current === 'receptionist' ? <ReceptionDesk key={current} {...staff}/> : <TherapistDesk key={current} {...staff}/>
}
