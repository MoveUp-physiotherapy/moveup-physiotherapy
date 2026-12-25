import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Building2, ChevronRight, ClipboardList, Eye, EyeOff, House, LayoutDashboard, Stethoscope, UserRound } from 'lucide-react'
import AdminDashboard from './AdminDashboard'
import Brand from './Brand'
import ClientsDesk from './ClientsDesk'
import ReceptionDesk from './ReceptionDesk'
import TherapistDesk from './TherapistDesk'
import { openAccount } from './lib/api'
import { supabase } from './lib/supabase'
import { useLook } from './lib/look'
import { roleLabels, roleNotes } from './lib/roles'
import './roles.css'
import './activity.css'
import './clients.css'

const OWNER = 'owner'
const viewInfo = {
  [OWNER]: { label: 'Clinic owner', note: 'Dashboard, payments, reports and team.', Icon: LayoutDashboard },
  receptionist: { label: roleLabels.receptionist, note: roleNotes.receptionist, Icon: ClipboardList },
  clinical_therapist: { label: roleLabels.clinical_therapist, note: roleNotes.clinical_therapist, Icon: Stethoscope },
  visiting_therapist: { label: roleLabels.visiting_therapist, note: roleNotes.visiting_therapist, Icon: House }
}
// Kept for this browser tab only, so that a refresh does not ask again.
const VIEW_KEY = 'moveup-role'
const PLACE_KEY = 'moveup-place'
const readKey = key => { try { return sessionStorage.getItem(key) } catch { return null } }
const storeKey = (key, value) => { try { value ? sessionStorage.setItem(key, value) : sessionStorage.removeItem(key) } catch { /* storage blocked: it is asked again after a refresh */ } }
// The sales pages and a clinic can belong to the same user, so the id alone is not enough.
const placeKey = place => `${place.software ? 'software' : 'clinic'}:${place.user_id}`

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
export function Card({ children, onSubmit, className = '' }) {
  const Tag = onSubmit ? 'form' : 'div'
  return <div className="admin-shell"><SignInArt/><Tag className={`admin-card ${onSubmit ? 'admin-login' : ''} ${className}`} onSubmit={onSubmit}><Brand/>{children}</Tag></div>
}
export const ErrorLine = ({ children }) => children ? <div className="admin-error" role="alert"><AlertCircle size={16}/>{children}</div> : null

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

export function PasswordField({ label, ...input }) {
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
    <span className="admin-eyebrow">WELCOME</span>
    <h1>{resetMode ? 'Reset your password' : 'Sign in'}</h1>
    <p>{resetMode ? 'Enter your account email address. We will email a secure password reset link. Staff can also ask the clinic owner for a new temporary password.' : 'Solo practitioners, clinic owners, reception and therapists all sign in here.'}</p>
    <label>Email address<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com"/></label>
    {!resetMode && <PasswordField label="Password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password"/>}
    <ErrorLine>{error}</ErrorLine>
    {sent && <div className="admin-success">{sent}</div>}
    <button className="admin-primary" disabled={busy}>{busy ? 'Please wait…' : resetMode ? 'Send reset link' : 'Sign in securely'}</button>
    <button type="button" className="admin-text-button" onClick={() => { setResetMode(v => !v); setError(''); setSent('') }}>{resetMode ? '← Back to sign in' : 'Forgot your password?'}</button>
    <p className="admin-back"><a href="#privacy">Privacy policy</a> · <a href="#terms">Terms of use</a></p>
  </Card>
}

// One login, more than one account. With only one left, it opens by itself.
function ChoosePlace({ places, only, onChoose, onSignOut }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choose = useCallback(async place => {
    setError(''); setBusy(true)
    try { onChoose(place); if (!place.current) await openAccount(place.user_id) }
    catch (failed) { setError(failed.message); setBusy(false) }
  }, [])
  useEffect(() => { if (only) choose(only) }, [])
  if (only) return <Card><h1>{error ? 'Could not open your account' : 'Opening your account…'}</h1><ErrorLine>{error}</ErrorLine>
    {error && <button type="button" className="admin-primary" onClick={() => choose(only)}>Try again</button>}<button type="button" className="admin-text-button" onClick={onSignOut}>Sign out</button></Card>
  return <Card className="role-card"><span className="admin-eyebrow">One login, {places.length} accounts</span><h1>Where are you working now?</h1><p>The patient lists are fully separate.</p>
    <div className="role-list">{places.map(x => {
      const Icon = x.software ? Building2 : x.kind === 'solo' ? UserRound : x.is_owner ? LayoutDashboard : x.roles.includes('visiting_therapist') ? House : Stethoscope
      const role = x.software ? (x.is_owner ? 'Software owner' : 'Salesman') : x.kind === 'solo' ? 'Solo practitioner' : [...(x.is_owner ? ['Clinic owner'] : []), ...x.roles.map(r => roleLabels[r])].join(', ')
      return <button key={placeKey(x)} type="button" className="role-choice" disabled={busy} onClick={() => choose(x)}><span className="role-choice-icon"><Icon size={22}/></span>
        <span><strong>{x.software ? 'Clients and sales' : x.kind === 'solo' ? 'My own patients' : x.clinic_name}</strong><small>{role}{x.visits_today > 0 && ` · ${x.visits_today} ${x.visits_today === 1 ? 'visit' : 'visits'} today`}</small></span><ChevronRight size={20}/></button>
    })}</div><ErrorLine>{error}</ErrorLine>
    <button type="button" className="admin-text-button" onClick={onSignOut}>Sign out</button></Card>
}

export default function Portal() {
  const [session, setSession] = useState(null)
  const [ready, setReady] = useState(false)
  const [recovery, setRecovery] = useState(false)
  const [message, setMessage] = useState('')
  const [access, setAccess] = useState(null)
  const [accessError, setAccessError] = useState('')
  const [view, setView] = useState(() => readKey(VIEW_KEY))
  const [places, setPlaces] = useState([])
  const [place, setPlace] = useState(() => readKey(PLACE_KEY))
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
    const [{ data, error }, { data: mine }] = await Promise.all([supabase.rpc('my_access'), supabase.rpc('my_places')])
    if (error) { setAccessError(`Could not check your access: ${error.message}`); return }
    setPlaces(mine || [])
    if (!data && !mine?.length) { setAccess(null); setAccessError('This account does not have active staff access. Please contact the clinic owner.'); return }
    setAccess(data || { roles: [] }) // sales people have no clinic
  }, [])
  // Depends on the person, not the session, because the session object also changes on every token refresh.
  useEffect(() => { setAccess(null); if (userId) loadAccess() }, [userId, loadAccess])

  const chooseView = next => { storeKey(VIEW_KEY, next); setView(next) }
  const choosePlace = next => { chooseView(null); storeKey(PLACE_KEY, next && placeKey(next)); setPlace(next && placeKey(next)) }
  const signOut = async () => { choosePlace(null); setMessage(''); await supabase.auth.signOut(); setSession(null) }

  if (!supabase) return <Card><h1>Sign-in is not available</h1><p>The database settings are missing from this version of the app.</p></Card>
  if (!ready) return <Card>Loading secure sign-in…</Card>
  if (recovery) return <NewPasswordForm eyebrow="ACCOUNT RECOVERY" title="Set a new password" intro="Choose a new password for your account."
    onSaved={async () => { await signOut(); setRecovery(false); setMessage('Password updated. Sign in with your new password.') }}/>
  if (!session) return <SignIn key={message} message={message}/>
  if (!access) return <Card><h1>{accessError ? 'No access yet' : 'Checking your access…'}</h1><ErrorLine>{accessError}</ErrorLine>
    {accessError && <button className="admin-primary" onClick={loadAccess}>Try again</button>}
    <button type="button" className="admin-text-button" onClick={signOut}>Sign out</button></Card>
  if (access.must_change_password) return <NewPasswordForm eyebrow="FIRST SIGN-IN" title="Set your own password" onSignOut={signOut} onSaved={loadAccess}
    intro={`Welcome, ${access.name}. You signed in with a temporary password. Choose your own password to continue.`}/>

  // Another tab may have opened another account, so the choice counts only while it fits the person who is signed in.
  const only = places.length === 1 ? places[0] : null
  const now = places.find(x => x.current && (x === only || placeKey(x) === place))
  if (places.length && !now) return <ChoosePlace places={places} only={only} onChoose={choosePlace} onSignOut={signOut}/>
  const onSwitchPlace = places.length > 1 ? () => choosePlace(null) : null
  if (now?.software) return <ClientsDesk onSignOut={signOut} onSwitchPlace={onSwitchPlace}/>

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
  const shared = { access, onSignOut: signOut, onSwitchRole: views.length > 1 ? () => chooseView(null) : null, onSwitchPlace }
  if (current === OWNER) return <AdminDashboard session={session} {...shared}/>
  const staff = { ...shared, role: current, permissions: new Set(role.permissions), reloadAccess: loadAccess }
  // The key makes a full reset on a role change, so nothing from one role stays on screen in the other.
  return current === 'receptionist' ? <ReceptionDesk key={current} {...staff}/> : <TherapistDesk key={current} {...staff}/>
}
