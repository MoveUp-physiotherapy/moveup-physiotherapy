import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Copy, MessageCircle, UserPlus } from 'lucide-react'
import { Sheet } from './DeskShell'
import { supabase } from './lib/supabase'
import { phoneProblem, typePhone } from './lib/phone'
import { useLook } from './lib/look'
import Pager from './Pager'
import { waLink } from './lib/whatsapp'
import TeamHours from './TeamHours'
import { roleLabels, roleNotes, roleOrder } from './lib/roles'

async function callStaffApi(path, body) {
  const { data } = await supabase.auth.getSession()
  const response = await fetch(`/api/staff${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token}` }, body: JSON.stringify(body) })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'The server did not answer. Please try again.')
  return result
}

export default function TeamSettings({ session, onChanged }) {
  const [team, setTeam] = useState(null)
  const look = useLook()
  const [part, setPart] = useState('people')
  const [notice, setNotice] = useState('')
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [login, setLogin] = useState(null) // shown once, never stored
  const [resetFor, setResetFor] = useState(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    const { data, error: failed } = await supabase.rpc('team_overview')
    if (failed) setNotice(`Could not load the team: ${failed.message}`); else setTeam(data)
  }, [])
  useEffect(() => { load() }, [load])

  const openForm = person => { setError(''); setForm(person ? { ...person, phone: person.phone || '' } : { id: null, full_name: '', phone: '', email: '', roles: [], is_active: true }) }
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }))
  const toggleRole = role => { setError(''); set('roles', form.roles.includes(role) ? form.roles.filter(x => x !== role) : [...form.roles, role]) }

  async function guarded(work) {
    setBusy(true); setError(''); setNotice('')
    try { await work(); await load(); onChanged() } catch (failed) { setError(failed.message) } finally { setBusy(false) }
  }
  const save = () => {
    if (!form.is_owner && !form.roles.length) { setError('Choose at least one role.'); return }
    const badPhone = form.phone.trim() && phoneProblem(form.phone, team.staff.find(x => x.id === form.id)?.phone)
    if (badPhone) { setError(badPhone); return }
    guarded(async () => {
      if (form.id) {
        const { error: failed } = await supabase.rpc('save_staff_member', { p_user_id: form.id, p_full_name: form.full_name, p_phone: form.phone, p_roles: form.roles, p_is_active: form.is_active })
        if (failed) throw failed
        setNotice(`✓ ${form.full_name.trim()} saved.`)
      } else {
        const { password } = await callStaffApi('', { full_name: form.full_name, phone: form.phone, email: form.email, roles: form.roles })
        setCopied(false); setLogin({ name: form.full_name.trim(), phone: form.phone, email: form.email.trim(), password })
      }
      setForm(null)
    })
  }
  const resetPassword = () => guarded(async () => {
    const { password } = await callStaffApi('/password', { user_id: resetFor.id })
    setCopied(false); setLogin({ name: resetFor.full_name, phone: resetFor.phone, email: resetFor.email, password }); setResetFor(null)
  })

  async function flip(item) {
    const change = allowed => setTeam(current => ({ ...current, permissions: current.permissions.map(x => x === item || (x.role === item.role && x.permission === item.permission) ? { ...x, allowed } : x) }))
    setNotice(''); change(!item.allowed)
    const { error: failed } = await supabase.rpc('set_role_permission', { p_role: item.role, p_permission: item.permission, p_allowed: !item.allowed })
    if (failed) { change(item.allowed); setNotice(`Could not change this: ${failed.message}`) }
  }

  const loginText = login && `Hello ${login.name}, here is your MoveUp login.\n\nOpen: ${window.location.origin}\nEmail: ${login.email}\nTemporary password: ${login.password}\n\nYou will choose your own password when you sign in.`
  const copy = async () => { try { await navigator.clipboard.writeText(loginText); setCopied(true) } catch { setCopied(false) } }
  const good = notice.startsWith('✓')

  if (!team) return <div className={notice ? 'admin-notice' : 'desk-empty'}>{notice || 'Loading the team…'}</div>
  return <div className="team">
    {notice && <div className={good ? 'admin-notice ok' : 'admin-notice'} role="status">{good ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}{notice.replace(/^✓ /, '')}</div>}
    <div className="team-head"><div className="activity-views" role="group" aria-label="Part of this page">{[['people', 'People'], ['hours', 'Hours and time off'], ['roles', 'What each role can do']].map(([key, label]) => <button key={key} type="button" aria-pressed={part === key} onClick={() => setPart(key)}>{label}</button>)}</div>{part === 'people' && <button type="button" className="admin-primary admin-add" onClick={() => openForm(null)}><UserPlus size={17}/> Add team member</button>}</div>
    {part === 'people' && <><ul className="team-list">{team.staff.map(x => <li key={x.id} className={x.is_active ? '' : 'is-off'}>
      <div className="team-who"><strong>{x.full_name}{x.id === session.user.id && ' (you)'}</strong><small>{x.email}{x.phone && ` · ${x.phone}`}</small></div>
      <div className="team-roles">{x.is_owner && <span className="role-tag owner">Clinic owner</span>}{x.roles.map(r => <span key={r} className="role-tag">{roleLabels[r]}</span>)}
        {!x.is_active && <span className="role-tag off">Switched off</span>}{x.is_active && x.must_change_password && <span className="role-tag wait">Has not set own password</span>}</div>
      <div className="appt-actions"><button type="button" className="admin-mini" onClick={() => openForm(x)}>Edit</button>{!x.is_owner && x.is_active && <button type="button" className="admin-mini" onClick={() => { setError(''); setResetFor(x) }}>New password</button>}</div>
    </li>)}</ul><Pager count={team.staff.length}/></>}

    {part === 'hours' && <TeamHours staff={team.staff}/>}

    {part === 'roles' && <><p className="team-note">A change works at once for everyone with that role. The clinic owner can always do everything.</p>
    {look === 'blue' ? <><div className="admin-table-wrap"><table className="role-table"><thead><tr><th>Permission</th>{roleOrder.map(role => <th key={role}>{roleLabels[role]}</th>)}</tr></thead>
      <tbody>{[...new Set(team.permissions.map(x => x.permission))].map(key => ({ permission: key, all: team.permissions.filter(x => x.permission === key) })).map(row => <tr key={row.permission}><th scope="row"><strong>{row.all[0].label}</strong>{[...new Set(row.all.map(x => x.description))].map(text => <small key={text}>{text}</small>)}</th>
        {roleOrder.map(role => { const x = team.permissions.find(p => p.role === role && p.permission === row.permission); return <td key={role}>{x ? <input type="checkbox" role="switch" aria-label={`${roleLabels[role]}: ${row.label}`} checked={x.allowed} onChange={() => flip(x)}/> : <span aria-label="Not for this role">–</span>}</td> })}</tr>)}</tbody></table></div><Pager count={new Set(team.permissions.map(x => x.permission)).size}/></>
    : <div className="switch-grid">{roleOrder.map(role => <section key={role} className="switch-card" aria-labelledby={`switch-${role}`}>
      <h3 id={`switch-${role}`}>{roleLabels[role]}</h3><p>{roleNotes[role]}</p>
      {team.permissions.filter(x => x.role === role).map(x => <label key={x.permission} className="switch-row">
        <span><strong>{x.label}</strong><small>{x.description}</small></span>
        <input type="checkbox" role="switch" checked={x.allowed} onChange={() => flip(x)}/>
      </label>)}
    </section>)}</div>}</>}

    {form && <Sheet title={form.id ? `Edit ${form.id === session.user.id ? 'your details' : 'team member'}` : 'Add team member'} intro={form.id ? form.email : 'This creates their login. You get a temporary password to send them.'} onClose={() => setForm(null)} onSubmit={save} busy={busy} error={error} submitLabel={form.id ? 'Save' : 'Create login'}>
      <div className="pf-grid">
        <label>Full name<input required minLength={2} maxLength={100} value={form.full_name} onChange={e => set('full_name', e.target.value)}/></label>
        <label>Phone number<input type="tel" maxLength={20} value={form.phone} onChange={e => set('phone', typePhone(e.target.value))}/></label>
        {!form.id && <label className="pf-wide">Email (used to sign in)<input required type="email" autoComplete="off" value={form.email} onChange={e => set('email', e.target.value)}/></label>}
        <fieldset className="pf-wide role-checks"><legend>{form.is_owner ? 'Extra roles for the owner (optional)' : 'Role. Choose more than one if needed.'}</legend>{roleOrder.map(role => <label key={role}><input type="checkbox" checked={form.roles.includes(role)} onChange={() => toggleRole(role)}/><span><strong>{roleLabels[role]}</strong><small>{roleNotes[role]}</small></span></label>)}</fieldset>
        {form.id && !form.is_owner && <label className="pf-wide switch-row"><span><strong>Can sign in</strong><small>{form.is_active || !form.open_visits ? 'Switch off when a person leaves. Their past records stay.' : `They still have ${form.open_visits} open ${form.open_visits === 1 ? 'visit' : 'visits'}. Give those to someone else in Appointments.`}</small></span><input type="checkbox" role="switch" checked={form.is_active} onChange={e => set('is_active', e.target.checked)}/></label>}
      </div></Sheet>}

    {resetFor && <Sheet title="Make a new temporary password?" intro={`The current password of ${resetFor.full_name} stops working.`} onClose={() => setResetFor(null)} onSubmit={resetPassword} busy={busy} error={error} submitLabel="Make new password"/>}

    {login && <div className="pf-backdrop"><div className="pf-modal" role="dialog" aria-label="Login details">
      <h2>Login for {login.name}</h2><p className="pf-sub">Send this now. The password is shown only once. If it is lost, make a new one from this page.</p>
      <dl className="login-details"><dt>Email</dt><dd>{login.email}</dd><dt>Temporary password</dt><dd><code>{login.password}</code></dd></dl>
      <div className="pf-actions"><button type="button" className="pf-cancel" onClick={() => setLogin(null)}>Done</button>
        <button type="button" className="admin-mini" onClick={copy}><Copy size={16}/> {copied ? 'Copied' : 'Copy'}</button>
        {login.phone && <a className="admin-primary pf-link" href={waLink(login.phone, loginText)} target="_blank" rel="noreferrer"><MessageCircle size={17}/>&nbsp;WhatsApp</a>}</div>
    </div></div>}
  </div>
}
