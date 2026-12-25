import { useMemo, useState } from 'react'
import { Copy, Mail, MessageCircle } from 'lucide-react'
import qrcode from 'qrcode-generator'
import { SOFTWARE_NAME } from './lib/brand'
import { LINK_DAYS, setupMessage, setupUrl } from './lib/clients'
import { waLink } from './lib/whatsapp'

// Shows a one-time link as a code to scan and as a message to send. The link is shown once and is not stored.
export default function ShareLink({ share, onSent, onClose }) {
  const [copied, setCopied] = useState(false)
  const text = setupMessage(share), first = share.name.split(' ')[0]
  const qr = useMemo(() => {
    const code = qrcode(0, 'M'); code.addData(setupUrl(share.token)); code.make()
    const size = code.getModuleCount()
    let path = ''
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`
    return { size, path }
  }, [share.token])
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); onSent() } catch { setCopied(false) } }
  return <div className="pf-backdrop"><div className="pf-modal share" role="dialog" aria-label="Send the link">
    <h2>Give {first} the link</h2><p className="pf-sub">The link works once and for {LINK_DAYS} days. A link that you made earlier stops working.</p>
    <div className="share-ways"><figure><svg viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`} shapeRendering="crispEdges" role="img" aria-label="QR code"><path d={qr.path} fill="#11211c"/></svg><figcaption>Sitting together? {first} scans this with the phone camera.</figcaption></figure>
      <div><h3>Not together? Send this message.</h3><p className="share-text">{text}</p></div></div>
    <div className="pf-actions"><button type="button" className="pf-cancel" onClick={onClose}>Done</button><button type="button" className="admin-mini" onClick={copy}><Copy size={16}/> {copied ? 'Copied' : 'Copy'}</button>
      <a className="admin-mini" href={`mailto:${share.email}?subject=${encodeURIComponent(`Your ${SOFTWARE_NAME.toLowerCase()} account`)}&body=${encodeURIComponent(text)}`} onClick={onSent}><Mail size={16}/> Email</a>
      <a className="admin-primary pf-link" href={waLink(share.phone, text)} target="_blank" rel="noreferrer" onClick={onSent}><MessageCircle size={17}/>&nbsp;WhatsApp</a></div></div></div>
}
