import { SOFTWARE_NAME } from './brand'
import { toDateInput } from './dates'

// Where a client stands, worked out from what the server knows. Nothing here is typed by hand.
export const LINK_DAYS = 3 // the same as in setup_links in the database
export const stageOf = c => c.declined_at ? 'declined' : !c.approved_at ? 'approve' : c.has_patient ? 'working' : c.used_at ? 'idle'
  : !c.link?.sent_at ? 'ready' : new Date(c.link.expires_at) < new Date() ? 'expired' : 'sent'
export const paymentDue = c => !!c.paid_until && !c.declined_at && c.paid_until < toDateInput(new Date())
export const accountName = c => c.kind === 'solo' ? c.owner_name : c.clinic_name
export const plusDays = days => { const d = new Date(); d.setDate(d.getDate() + days); return toDateInput(d) }
const fmtTime = v => new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
export { fmtTime as fmtWhen }
const since = v => { const days = Math.round((new Date(toDateInput(new Date())) - new Date(toDateInput(new Date(v)))) / 864e5); return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago` }
export const nowText = c => c.approved_at && !c.is_active ? 'Switched off. Nobody of this client can sign in' : ({
  declined: 'Not approved',
  approve: `Waiting for approval, added ${since(c.created_at)}`,
  ready: 'Approved. The link is not sent yet',
  sent: c.link?.opened_at ? 'Opened the link, but has not finished' : `Link sent ${since(c.link?.sent_at)}, not opened`,
  expired: 'The link is too old. Send a new one',
  idle: `Password set ${since(c.used_at)}, but no patient yet`,
  working: 'Working. First patient is added'
})[stageOf(c)]

const firstName = name => name.trim().split(/\s+/)[0]
export const setupUrl = token => `${window.location.origin}/#setup-${token}`
// share: { name, account, email, token, expires_at, has_login, sales }
export function setupMessage(s) {
  const account = s.sales ? 'sales login' : `account${s.account && s.account !== s.name ? ` for ${s.account}` : ''}`
  const what = s.has_login ? 'Open this link and sign in with the email and password you already use:' : 'Open this link and choose your own password:'
  return `Hello ${firstName(s.name)}, your ${SOFTWARE_NAME.toLowerCase()} ${account} is ready.\n\n${what}\n${setupUrl(s.token)}\n\nYour sign-in email: ${s.email}\nThe link works once, until ${fmtTime(s.expires_at)}. Please do not forward it.`
}
