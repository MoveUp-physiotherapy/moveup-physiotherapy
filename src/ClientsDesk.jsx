import { useCallback, useEffect, useState } from 'react'
import { Building2, Plus, UserRound, UsersRound } from 'lucide-react'
import DeskShell, { Sheet } from './DeskShell'
import ShareLink from './ShareLink'
import { SOFTWARE_NAME } from './lib/brand'
import { accountName, fmtWhen, nowText, paymentDue, plusDays, stageOf } from './lib/clients'
import { fmtDate } from './lib/dates'
import { phoneProblem, typePhone } from './lib/phone'
import { supabase } from './lib/supabase'
import './clients.css'

const kinds = {
  solo: { label: 'Solo practitioner', note: 'Works alone. Own patients, visits and payments. No team pages.', Icon: UserRound },
  clinic: { label: 'Clinic', note: 'Has a team. The owner adds reception and therapists.', Icon: Building2 }
}
const groups = { all: 'All', approve: 'To approve', link: 'Link not used', idle: 'Not started', working: 'Working', due: 'Payment due' }
const inGroup = (c, group) => group === 'all' || (group === 'due' ? paymentDue(c) : group === 'link' ? ['ready', 'sent', 'expired'].includes(stageOf(c)) : stageOf(c) === group)
const trail = c => [['Approved', c.approved_at], ['Link sent', c.link?.sent_at], ['Password set', c.used_at], ['First patient', c.has_patient]]
const linkButtons = { ready: 'Send link', sent: 'Send again', expired: 'Send new link' }

// For the software owner and the sales team. The server sends a salesman only the clients that they added, and never a patient.
export default function ClientsDesk({ onSignOut, onSwitchPlace }) {
  const [data, setData] = useState(null)
  const [tab, setTab] = useState('clients')
  const [group, setGroup] = useState('all')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState(null)
  const [approving, setApproving] = useState(null)
  const [open, setOpen] = useState(null)
  const [person, setPerson] = useState(null)
  const [share, setShare] = useState(null)

  const call = async (name, args) => { const { data: result, error: failed } = await supabase.rpc(name, args); if (failed) throw failed; return result }
  const load = useCallback(async () => {
    const { data: result, error: failed } = await supabase.rpc('clients_data')
    if (failed) setNotice(`Could not load the clients: ${failed.message}`); else setData(result)
  }, [])
  useEffect(() => { load() }, [load])

  async function guarded(work) {
    setBusy(true); setError(''); setNotice('')
    try { await work(); await load(); return true } catch (failed) { setError(failed.message); return false } finally { setBusy(false) }
  }
  // Buttons in the list have no window of their own, so their problem is shown at the top of the page.
  const fromList = work => async () => { setBusy(true); setNotice(''); try { await work(); await load() } catch (failed) { setNotice(failed.message) } finally { setBusy(false) } }
  const makeLink = async c => setShare({ client_id: c.id, name: c.owner_name, account: accountName(c), phone: c.phone, email: c.email, ...await call('client_link', { p_client_id: c.id }) })
  const makeMemberLink = async m => setShare({ sales: true, name: m.name, phone: m.phone, email: m.email, ...await call('software_member_link', { p_member_id: m.id }) })
  const linkSent = async () => { if (share.client_id) { await supabase.rpc('client_link_sent', { p_client_id: share.client_id }); load() } }

  if (!data) return <DeskShell access={{ name: '', clinic_name: SOFTWARE_NAME }} role="" tabs={[]} title="Clients" notice={notice} busy={false} onRefresh={load} onSignOut={onSignOut} onSwitchPlace={onSwitchPlace}><div className="desk-empty">{notice ? '' : 'Loading the clients…'}</div></DeskShell>
  const boss = data.me.is_owner, clients = data.clients
  const straight = boss || !data.approve_clients // no approval step for this person
  const list = clients.filter(c => inGroup(c, group))
  const set = (key, value) => { setError(''); setForm(f => ({ ...f, [key]: value })) }
  const edit = (setter, value) => { setError(''); setNotice(''); setter(value) }

  const add = () => {
    if (!form.kind) { setError('Choose solo practitioner or clinic.'); return }
    const bad = phoneProblem(form.phone)
    if (bad) { setError(bad); return }
    guarded(async () => {
      const { id, approved } = await call('client_add', { p_details: { ...form, clinic_name: form.kind === 'clinic' ? form.clinic_name : '' } })
      const name = form.kind === 'clinic' ? form.clinic_name : form.owner_name
      setForm(null); setGroup('all')
      if (approved) await makeLink({ ...form, id }); else setNotice(`✓ ${name.trim()} is added. You can send the link after it is approved.`)
    })
  }
  const decide = yes => guarded(async () => {
    await call('client_decide', { p_client_id: approving.id, p_approve: yes, p_paid_until: yes ? approving.until || null : null })
    const c = approving; setApproving(null)
    if (yes) await makeLink(c)
  })
  const saveOpen = () => boss && open.approved_at
    ? guarded(async () => { await call('client_save', { p_client_id: open.id, p_paid_until: open.until || null, p_is_active: open.on }); setOpen(null); setNotice(`✓ ${accountName(open)} saved.`) })
    : setOpen(null)
  const addPerson = () => {
    const bad = phoneProblem(person.phone)
    if (bad) { setError(bad); return }
    guarded(async () => {
      const { id } = await call('software_member_add', { p_name: person.name, p_phone: person.phone, p_email: person.email })
      setPerson(null); await makeMemberLink({ ...person, id })
    })
  }

  const tabs = [{ key: 'clients', label: boss ? 'Clients' : 'My clients', Icon: Building2, count: boss ? clients.filter(c => stageOf(c) === 'approve').length : 0 }, ...(boss ? [{ key: 'sales', label: 'Sales team', Icon: UsersRound }] : [])]
  return <DeskShell access={{ name: data.me.name, clinic_name: SOFTWARE_NAME }} role={boss ? 'Software owner' : 'Salesman'} tabs={tabs} tab={tab} onTab={setTab} title={tabs.find(x => x.key === tab).label} notice={notice} busy={busy}
    onRefresh={() => { setNotice(''); load() }} onSignOut={onSignOut} onSwitchPlace={onSwitchPlace}>
    {tab === 'clients' && <div className="clients">
      <div className="clients-bar"><div className="stage-bar">{Object.entries(groups).filter(([key]) => boss || key !== 'due').map(([key, label]) => <button key={key} type="button" className={group === key ? 'stage-chip on' : 'stage-chip'} aria-pressed={group === key} onClick={() => setGroup(key)}>{label} <b>{clients.filter(c => inGroup(c, key)).length}</b></button>)}</div>
        <button type="button" className="admin-primary admin-add" onClick={() => edit(setForm, { kind: '', owner_name: '', clinic_name: '', phone: '', email: '', city: '', note: '', paid_until: '' })}><Plus size={17}/> New client</button></div>
      <ul className="client-list">{list.map(c => {
        const stage = stageOf(c), Icon = kinds[c.kind].Icon, steps = trail(c), details = () => edit(setOpen, { ...c, until: c.paid_until || '', on: c.is_active })
        return <li key={c.id}>
          <div className="client-who"><span className="client-icon" title={kinds[c.kind].label}><Icon size={21}/></span><div><button type="button" className="linklike" onClick={details}>{accountName(c)}</button><small>{c.kind === 'clinic' && `${c.owner_name} · `}{c.phone} · {c.city}{boss && c.added_by !== data.me.name && ` · added by ${c.added_by}`}</small></div></div>
          <div className={`client-now is-${stage}`}><span className="trail" role="img" aria-label={`${steps.filter(x => x[1]).length} of 4 steps done`}>{steps.map(([name, on]) => <i key={name} className={on ? 'on' : ''}/>)}</span><span>{nowText(c)}</span>
            {paymentDue(c) && <span className="role-tag off">Payment due since {fmtDate(c.paid_until)}</span>}</div>
          <div className="client-do">{stage === 'approve' && boss ? <button type="button" className="admin-mini primary" onClick={() => edit(setApproving, { ...c, until: '' })}>Check and approve</button>
            : linkButtons[stage] && c.is_active ? <button type="button" className={stage === 'sent' ? 'admin-mini' : 'admin-mini primary'} disabled={busy} onClick={fromList(() => makeLink(c))}>{linkButtons[stage]}</button>
            : stage === 'idle' && c.is_active ? <a className="admin-mini" href={`tel:${c.phone}`}>Call and help</a> : <button type="button" className="admin-mini" onClick={details}>Details</button>}</div>
        </li>
      })}{!list.length && <li className="client-none">{clients.length ? 'No client in this group.' : 'No client yet. Press New client to add the first one.'}</li>}</ul>
      <p className="clients-foot">This page shows only the account and its status. It never shows a client’s patients.</p>
    </div>}

    {tab === 'sales' && <div className="team">
      <label className="switch-row approve-switch"><span><strong>I approve each new client</strong><small>{data.approve_clients ? 'A salesman adds the client. The link can be sent only after you approve.' : 'A salesman can add a client and send the link at once.'}</small></span><input type="checkbox" role="switch" checked={data.approve_clients} disabled={busy} onChange={e => { const approve = e.target.checked; fromList(() => call('software_set_approval', { p_approve: approve }))() }}/></label>
      <div className="team-head"><h2>People</h2><button type="button" className="admin-primary admin-add" onClick={() => edit(setPerson, { name: '', phone: '', email: '' })}><Plus size={17}/> Add salesman</button></div>
      <ul className="team-list">{data.team.map(m => <li key={m.id} className={m.is_active ? '' : 'is-off'}><div className="team-who"><strong>{m.name}{m.id === data.me.id && ' (you)'}</strong><small>{m.email}</small></div>
        <div className="team-roles"><span className={m.is_owner ? 'role-tag owner' : 'role-tag'}>{m.is_owner ? 'Software owner' : 'Salesman'}</span>{!m.is_active ? <span className="role-tag off">Switched off</span> : !m.has_login && <span className="role-tag wait">Has not used the link</span>}<span className="client-wait">{m.clients} {m.clients === 1 ? 'client' : 'clients'}, {m.working} working</span></div>
        <div className="appt-actions">{!m.has_login && m.is_active && <button type="button" className="admin-mini" disabled={busy} onClick={fromList(() => makeMemberLink(m))}>Send link</button>}{!m.is_owner && <button type="button" className="admin-mini" disabled={busy} onClick={fromList(() => call('software_member_switch', { p_member_id: m.id, p_is_active: !m.is_active }))}>{m.is_active ? 'Switch off' : 'Switch on'}</button>}</div></li>)}</ul>
      <p className="clients-foot">A salesman sees only the clients that they added.</p></div>}

    {form && <Sheet title="New client" intro={straight ? 'This makes their account and a link to set their own password.' : 'The software owner checks it once. After that you can send the link.'} onClose={() => setForm(null)} onSubmit={add} busy={busy} error={error} submitLabel={straight ? 'Create account' : 'Send for approval'}>
      <fieldset className="kind-choice"><legend>How do they work?</legend>{Object.entries(kinds).map(([key, { label, note, Icon }]) => <label key={key} className={form.kind === key ? 'on' : ''}><input type="radio" name="kind" checked={form.kind === key} onChange={() => set('kind', key)}/><Icon size={22}/><strong>{label}</strong><small>{note}</small></label>)}</fieldset>
      <div className="pf-grid">
        {form.kind === 'clinic' && <label className="pf-wide">Clinic name<input required minLength={2} maxLength={100} value={form.clinic_name} onChange={e => set('clinic_name', e.target.value)}/></label>}
        <label>{form.kind === 'clinic' ? 'Owner’s full name' : 'Full name'}<input required minLength={2} maxLength={100} value={form.owner_name} onChange={e => set('owner_name', e.target.value)}/></label>
        <label>Phone (WhatsApp)<input required type="tel" maxLength={20} value={form.phone} onChange={e => set('phone', typePhone(e.target.value))}/></label>
        <label>Email (used to sign in)<input required type="email" autoComplete="off" value={form.email} onChange={e => set('email', e.target.value)}/></label>
        <label>City<input required minLength={2} maxLength={60} value={form.city} onChange={e => set('city', e.target.value)}/></label>
        {boss ? <PaidUntil value={form.paid_until} onChange={value => set('paid_until', value)}/> : <label className="pf-wide">Note (optional)<input maxLength={300} value={form.note} onChange={e => set('note', e.target.value)} placeholder="e.g. wants to start on Monday"/></label>}
      </div></Sheet>}

    {approving && <Sheet title={`Approve ${accountName(approving)}?`} intro="After this, their link can be sent." onClose={() => setApproving(null)} onSubmit={() => decide(true)} busy={busy} error={error} submitLabel="Approve">
      <Facts client={approving}/>
      <div className="pf-grid"><PaidUntil value={approving.until} onChange={until => setApproving(a => ({ ...a, until }))}/></div>
      <button type="button" className="linklike stop-link" disabled={busy} onClick={() => decide(false)}>Do not approve</button></Sheet>}

    {open && <Sheet title={accountName(open)} intro={nowText(open)} onClose={() => setOpen(null)} onSubmit={saveOpen} busy={busy} error={error} submitLabel={boss && open.approved_at ? 'Save' : 'Done'}>
      <ol className="client-steps">{trail(open).map(([name, value]) => <li key={name} className={value ? 'on' : ''}><strong>{name}</strong><small>{value === true ? 'Yes' : value ? fmtWhen(value) : 'Not yet'}</small></li>)}</ol>
      <Facts client={open}/>
      {boss && open.approved_at && <><div className="pf-grid"><PaidUntil value={open.until} onChange={until => setOpen(o => ({ ...o, until }))}/></div>
        <label className="switch-row"><span><strong>Account is on</strong><small>Switch off if a client leaves. Their records stay safe, but nobody of this client can use this account.</small></span><input type="checkbox" role="switch" checked={open.on} onChange={e => { const on = e.target.checked; setOpen(o => ({ ...o, on })) }}/></label></>}
      {open.used_at && <p className="clients-foot">A forgotten password is reset by the client, from the sign-in page. The sales team cannot make a new password for a client who has started.</p>}</Sheet>}

    {person && <Sheet title="Add salesman" intro="They get a link to set their own password. They see only their own clients." onClose={() => setPerson(null)} onSubmit={addPerson} busy={busy} error={error} submitLabel="Create login">
      <div className="pf-grid">
        <label>Full name<input required minLength={2} maxLength={100} value={person.name} onChange={e => edit(setPerson, { ...person, name: e.target.value })}/></label>
        <label>Phone (WhatsApp)<input required type="tel" maxLength={20} value={person.phone} onChange={e => edit(setPerson, { ...person, phone: typePhone(e.target.value) })}/></label>
        <label className="pf-wide">Email (used to sign in)<input required type="email" autoComplete="off" value={person.email} onChange={e => edit(setPerson, { ...person, email: e.target.value })}/></label></div></Sheet>}

    {share && <ShareLink share={share} onSent={linkSent} onClose={() => setShare(null)}/>}
  </DeskShell>
}

const PaidUntil = ({ value, onChange }) => <label className="pf-wide">Paid until<input type="date" value={value} onChange={e => onChange(e.target.value)}/>
  <small>Change it by hand each time they pay. <button type="button" className="linklike" onClick={() => onChange(plusDays(30))}>30 days from today</button><br/>When the date passes, you see “Payment due”. The client is not locked out by itself.</small></label>

const Facts = ({ client: c }) => <dl className="login-details client-facts">{[['Type', kinds[c.kind].label], ['Name', c.owner_name], ['Phone', c.phone], ['Email', c.email], ['City', c.city], ['Added by', c.added_by], ['Note', c.note]].filter(x => x[1]).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
