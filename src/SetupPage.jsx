import { useEffect, useState } from 'react'
import { Card, ErrorLine, PasswordField } from './Portal'
import { callServer } from './lib/api'
import { fmtWhen, LINK_DAYS } from './lib/clients'
import { supabase } from './lib/supabase'

const problems = {
  used: ['This link was already used', 'If you set your password with it, please sign in. If you did not, tell the person who sent it to you.'],
  replaced: ['There is a newer link', 'The person who sent you this link made a new one later. Please open the newest message.'],
  expired: ['This link is too old', `A link works for ${LINK_DAYS} days. Ask the person who sent it for a new one.`],
  unknown: ['This link does not work', 'Please open the full link from the message, or ask the person who sent it for a new one.']
}

// The page behind the one-time link of a new client or salesman.
export default function SetupPage({ token, onDone }) {
  const [info, setInfo] = useState(null)
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const check = async () => { setError(''); try { setInfo(await callServer('/api/setup/check', { token })) } catch (failed) { setError(failed.message) } }
  useEffect(() => { check() }, [token])

  if (!info) return <Card><h1>{error ? 'Could not open the link' : 'Opening your link…'}</h1><ErrorLine>{error}</ErrorLine>{error && <button type="button" className="admin-primary" onClick={check}>Try again</button>}</Card>
  if (info.state !== 'open') {
    const [title, text] = problems[info.state] || problems.unknown
    return <Card><h1>{title}</h1><p>{text}</p><button type="button" className="admin-primary" onClick={onDone}>Go to sign in</button></Card>
  }

  async function save(event) {
    event.preventDefault(); setError('')
    if (!info.has_login && password.length < 8) { setError('Use a password with at least 8 characters.'); return }
    if (!info.has_login && password !== repeat) { setError('The passwords do not match.'); return }
    setBusy(true)
    const signIn = async () => { const { error: failed } = await supabase.auth.signInWithPassword({ email: info.email, password }); if (failed) throw failed }
    try {
      // A person with a login proves first that it is theirs. A new person gets the login from the server, then signs in.
      if (info.has_login) await signIn()
      await callServer('/api/setup/finish', { token, ...(!info.has_login && { password }) })
      if (!info.has_login) await signIn()
      onDone()
    } catch (failed) { setError(failed.message); setBusy(false) }
  }
  const sales = info.kind === 'software', solo = info.kind === 'solo'
  return <Card onSubmit={save} className="setup-card">
    <span className="admin-eyebrow">{sales ? 'Your sales login' : solo ? 'Your own account' : 'Your clinic account'}</span>
    <h1>Welcome, {info.name.split(' ')[0]}</h1>
    <p>{info.has_login ? `You already have a login, so no new password is needed. Enter your usual password, and ${sales ? 'the sales pages are' : 'this account is'} added to it.` : 'Choose your own password. Nobody else can see it, not even the person who sent you this link.'}</p>
    <dl className="setup-facts">{!sales && <div><dt>{solo ? 'Account' : 'Clinic'}</dt><dd>{info.clinic_name}</dd></div>}<div><dt>Your sign-in email</dt><dd>{info.email}</dd></div></dl>
    {/* Hidden, so that a password manager saves the password with the right email. */}
    <input type="email" autoComplete="username" value={info.email} readOnly tabIndex={-1} aria-hidden="true" style={{ display: 'none' }}/>
    {info.has_login ? <PasswordField label="Your usual password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)}/>
      : <><PasswordField label="New password" autoComplete="new-password" maxLength={72} required value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 8 characters"/>
        <PasswordField label="Enter it again" autoComplete="new-password" maxLength={72} required value={repeat} onChange={e => setRepeat(e.target.value)}/></>}
    <ErrorLine>{error}</ErrorLine>
    <button className="admin-primary" disabled={busy}>{busy ? 'Please wait…' : info.has_login ? 'Add to my login' : 'Set password and open'}</button>
    <p className="setup-small">This link works once, until {fmtWhen(info.expires_at)}. <a href="#privacy">Privacy policy</a> · <a href="#terms">Terms of use</a></p>
  </Card>
}
