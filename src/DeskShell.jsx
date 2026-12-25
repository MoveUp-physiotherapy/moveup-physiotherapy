import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, LogOut, Menu, RefreshCw, Repeat2, X } from 'lucide-react'
import { roleLabels } from './lib/roles'
import LookSwitch from './LookSwitch'
import { useTableCards } from './lib/useTableCards'
import Brand from './Brand'
import './admin-patients.css'

// Frame around the reception and therapist screens. Same look as the owner's dashboard.
export default function DeskShell({ access, role, tabs, tab, onTab, title, notice, busy, onRefresh, onSignOut, onSwitchRole, onSwitchPlace, children }) {
  useTableCards()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const close = event => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  const go = key => { onTab(key); setOpen(false); window.scrollTo(0, 0) }
  const good = notice.startsWith('✓')
  return <div className="admin-app desk">
    <button type="button" className={open ? 'admin-sidebar-backdrop is-open' : 'admin-sidebar-backdrop'} aria-label="Close menu" aria-hidden={!open} tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}/>
    <aside id="desk-menu" className={open ? 'admin-sidebar is-open' : 'admin-sidebar'} aria-label="Menu">
      <Brand clinic={access.clinic_name}/>
      <span className="nav-group blue-only">{role === 'receptionist' ? 'Front desk' : roleLabels[role] ? 'My work' : 'Sales'}</span>
      {tabs.map(({ key, label, Icon, count }) => <button key={key} type="button" className={tab === key ? 'selected' : ''} onClick={() => go(key)}><Icon size={18}/> {label}{count > 0 && <b className="is-waiting">{count}</b>}</button>)}
      {onSwitchRole && <button type="button" onClick={onSwitchRole}><Repeat2 size={18}/> Switch role</button>}
      {onSwitchPlace && <button type="button" onClick={onSwitchPlace}><Repeat2 size={18}/> Switch account</button>}
      <LookSwitch/>
      <div className="nav-person"><strong>{access.name}</strong><small>{roleLabels[role] || role}</small></div>
      <button type="button" className="admin-logout" onClick={onSignOut}><LogOut size={17}/> Sign out</button>
    </aside>
    <main className="admin-main">
      <header className="admin-top">
        <div className="admin-top-heading">
          <button type="button" className="admin-menu-toggle" aria-label="Open menu" aria-expanded={open} aria-controls="desk-menu" onClick={() => setOpen(v => !v)}>{open ? <X size={21}/> : <Menu size={21}/>}</button>
          <div><h1>{title}</h1><p>{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })} · {access.clinic_name}</p></div>
        </div>
        <button type="button" className="admin-refresh" aria-label="Refresh" onClick={onRefresh} disabled={busy}><RefreshCw size={16} className={busy ? 'spin' : ''}/> <span>Refresh</span></button>
      </header>
      {notice && <div className={good ? 'admin-notice ok' : 'admin-notice'} role="status">{good ? <CheckCircle2 size={16}/> : <AlertCircle size={16}/>}{notice.replace(/^✓ /, '')}</div>}
      {children}
    </main>
    {tabs.length > 1 && <nav className="admin-tabbar" aria-label="Quick navigation" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map(({ key, label, Icon, count }) => <button key={key} type="button" aria-current={tab === key ? 'page' : undefined} onClick={() => go(key)}><Icon size={21}/><span>{label}</span>{count > 0 && <b aria-label={`${count} new`}>{count}</b>}</button>)}
    </nav>}
  </div>
}

export function Sheet({ title, intro, onClose, onSubmit, busy, error, submitLabel, children }) {
  return <div className="pf-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}><form className="pf-modal" onSubmit={e => { e.preventDefault(); onSubmit() }} aria-label={title}>
    <button type="button" className="pf-close" onClick={onClose} disabled={busy} aria-label="Close"><X size={18}/></button>
    <h2>{title}</h2>{intro && <p className="pf-sub">{intro}</p>}
    {children}
    {error && <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div>}
    <div className="pf-actions"><button type="button" className="pf-cancel" onClick={onClose} disabled={busy}>Close</button><button className="admin-primary" disabled={busy}>{busy ? 'Please wait…' : submitLabel}</button></div>
  </form></div>
}
