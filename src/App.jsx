import { useEffect, useState } from 'react'
import AdminDashboard from './AdminDashboard'
import LegalPage from './LegalPages'
import moveupLogo from './moveup-logo.png'
import { Activity, ArrowUpRight, CheckCircle2, ChevronDown, Clock3, HeartPulse, House, Menu, MessageCircle, ShieldCheck, Stethoscope, Users, X, CalendarDays } from 'lucide-react'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import './styles.css'

const services = [
  { icon: Activity, title: 'Musculoskeletal physiotherapy', text: 'Assessment and rehabilitation for back, neck, joint and muscle conditions.' },
  { icon: HeartPulse, title: 'Post-operative rehabilitation', text: 'Structured recovery support following orthopaedic and other surgeries.' },
  { icon: Users, title: 'Neurological rehabilitation', text: 'Individualised movement and functional rehabilitation at home.' },
  { icon: Stethoscope, title: 'Sports physiotherapy', text: 'Injury management, rehabilitation and return-to-sport planning.' }
]
const faqs = [
  ['How does a home visit work?', 'Send an appointment request with your contact details, locality and the service you need. The MoveUp team will contact you to discuss your requirements and available timings.'],
  ['Which areas do you cover?', 'Enter your area or locality in the booking form. The team will confirm whether a home visit is available at your location.'],
  ['Is my appointment confirmed after submitting the form?', 'Not immediately. The form sends an appointment request. The team will contact you to discuss availability and confirm the visit.'],
  ['What should I keep ready?', 'If available, keep relevant medical reports, imaging and post-operative instructions ready for your physiotherapist.']
]
const blank = { name: '', phone: '', area: '', service: '', preferredDate: '', notes: '', whatsappConsent: false }

export default function App() {
  const [menu, setMenu] = useState(false)
  const [booking, setBooking] = useState(false)
  const [form, setForm] = useState(blank)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('')
  const [busy, setBusy] = useState(false)
  const [faq, setFaq] = useState(0)
  const [hash, setHash] = useState(window.location.hash)
  useEffect(() => {
    const syncRoute = () => { setHash(window.location.hash); if (window.location.hash === '#privacy' || window.location.hash === '#terms') window.scrollTo(0, 0) }
    window.addEventListener('hashchange', syncRoute)
    return () => window.removeEventListener('hashchange', syncRoute)
  }, [])
  if (hash === '#admin') return <AdminDashboard />
  if (hash === '#privacy') return <LegalPage kind="privacy" />
  if (hash === '#terms') return <LegalPage kind="terms" />

  function change(e) {
    const { name, value, type, checked } = e.target
    setForm(p => ({ ...p, [name]: type === 'checkbox' ? checked : value }))
  }
  function openBooking() { setMessage(''); setMessageType(''); setBooking(true); setMenu(false) }

  async function submit(e) {
    e.preventDefault()
    setMessage('')
    if (!isSupabaseConfigured || !supabase) {
      setMessageType('error'); setMessage('The booking service is temporarily unavailable. Please contact MoveUp directly.'); return
    }
    const name = form.name.trim(), phone = form.phone.trim(), area = form.area.trim(), notes = form.notes.trim()
    const digits = (phone.match(/\d/g) || []).length
    if (name.length < 2 || name.length > 100) { setMessageType('error'); setMessage('Please enter a valid name.'); return }
    if (phone.length < 7 || phone.length > 20 || !/^[+\d\s()-]+$/.test(phone) || digits < 7 || digits > 15) { setMessageType('error'); setMessage('Please enter a valid phone number.'); return }
    if (area.length < 2 || area.length > 120) { setMessageType('error'); setMessage('Please enter a valid area or locality.'); return }
    if (!services.some(s => s.title === form.service)) { setMessageType('error'); setMessage('Please select a service.'); return }
    if (notes.length > 1000) { setMessageType('error'); setMessage('Your note must not exceed 1000 characters.'); return }
    setBusy(true)
    try {
      const { error } = await supabase.from('booking_requests').insert({
        patient_name: name, phone, area, service: form.service,
        preferred_date: form.preferredDate || null, notes: notes || null,
        whatsapp_consent: form.whatsappConsent
      })
      if (error) throw error
      setForm(blank); setMessageType('success')
      setMessage('Your request has been received. The MoveUp team will contact you to discuss availability.')
    } catch (err) {
      console.error('MoveUp booking submission error:', err)
      setMessageType('error'); setMessage('We could not submit your request right now. Please try again shortly.')
    } finally { setBusy(false) }
  }

  return <div className="site">
    <header className="header">
      <a className="brand brand-logo" href="#home" aria-label="MoveUp Physiotherapy home"><img src={moveupLogo} alt="MoveUp Physiotherapy" /></a>
      <button className="menu-toggle" aria-label="Toggle navigation" onClick={() => setMenu(v => !v)}>{menu ? <X/> : <Menu/>}</button>
      <nav className={menu ? 'nav open' : 'nav'}>
        <a href="#services" onClick={() => setMenu(false)}>Services</a><a href="#approach" onClick={() => setMenu(false)}>Our approach</a><a href="#process" onClick={() => setMenu(false)}>How it works</a><a href="#faq" onClick={() => setMenu(false)}>FAQs</a>
        <button className="btn btn-dark nav-btn" onClick={openBooking}>Request a visit <ArrowUpRight size={16}/></button>
      </nav>
    </header>

    <main id="home">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><i/> PHYSIOTHERAPY, AT YOUR PLACE</div>
          <h1>Better movement.<br/><em>Stronger living.</em></h1>
          <p className="hero-lead">Personalised physiotherapy and rehabilitation delivered at home, with care shaped around your goals, your routine and your recovery.</p>
          <div className="hero-actions"><button className="btn btn-dark btn-lg" onClick={openBooking}>Request a home visit <ArrowUpRight size={18}/></button><a className="text-link" href="#services">Explore our services <span>→</span></a></div>
          <div className="trust"><span><ShieldCheck size={16}/> Individualised care</span><span><HeartPulse size={16}/> Goal-led rehabilitation</span></div>
        </div>
        <div className="hero-art" aria-label="Illustration representing home-based physiotherapy">
          <div className="art-ring r1"/><div className="art-ring r2"/><div className="art-sun"/>
          <div className="person"><div className="head"/><div className="torso"/><div className="arm a1"/><div className="arm a2"/><div className="leg l1"/><div className="leg l2"/></div>
          <div className="art-shadow"/>
          <div className="float-card fc1"><span><House size={17}/></span><div><b>Care at home</b><small>Comfortable surroundings</small></div></div>
          <div className="float-card fc2"><span>✓</span><div><b>Progress with purpose</b><small>A plan built around you</small></div></div>
          <div className="art-caption">MOVE WITH CONFIDENCE</div>
        </div>
      </section>

      <section className="principles">
        <div><span><Stethoscope size={19}/></span><p><b>Assessment-led</b><small>Understand before treating</small></p></div>
        <div><span><Activity size={19}/></span><p><b>Goal-oriented</b><small>Work towards what matters</small></p></div>
        <div><span><House size={19}/></span><p><b>Home-based</b><small>Rehabilitation where you live</small></p></div>
        <div><span><Clock3 size={19}/></span><p><b>Coordinated visits</b><small>Timings confirmed with you</small></p></div>
      </section>

      <section className="section services" id="services">
        <div className="section-heading"><div><div className="eyebrow">HOW WE CAN HELP</div><h2>Care that meets you<br/><em>where you are.</em></h2></div><p>The right rehabilitation starts with understanding the person, not just the condition. Explore the areas we support.</p></div>
        <div className="service-grid">{services.map(({icon:Icon,title,text},i)=><article className="service-card" key={title}><div className="service-top"><span><Icon size={22}/></span><small>0{i+1}</small></div><h3>{title}</h3><p>{text}</p><button onClick={openBooking}>Enquire about this service <ArrowUpRight size={15}/></button></article>)}</div>
      </section>

      <section className="approach" id="approach">
        <div className="approach-visual"><div className="approach-ring ar1"/><div className="approach-ring ar2"/><div className="plan-card"><span><CalendarDays size={25}/></span><b>Your goals guide the plan.</b><small>Assess · Plan · Treat · Review</small></div><div className="orbit-label">PERSON-CENTRED REHABILITATION</div></div>
        <div className="approach-copy"><div className="eyebrow light">THE MOVEUP APPROACH</div><h2>Thoughtful care.<br/><em>Meaningful progress.</em></h2><p>Rehabilitation should be clear, collaborative and relevant to daily life. We focus on understanding your needs, setting practical goals and reviewing progress along the way.</p><ul><li><CheckCircle2/> A focused assessment of your needs and goals</li><li><CheckCircle2/> A rehabilitation plan tailored to your situation</li><li><CheckCircle2/> Ongoing review and adjustment as needed</li></ul><button className="btn btn-light btn-lg" onClick={openBooking}>Talk to MoveUp <ArrowUpRight size={17}/></button></div>
      </section>

      <section className="section process" id="process">
        <div className="center-heading"><div className="eyebrow">A SIMPLE WAY TO GET STARTED</div><h2>From request to <em>rehabilitation.</em></h2><p>We make it straightforward to discuss the support you need.</p></div>
        <div className="steps">
          <article><small>01</small><span><MessageCircle/></span><h3>Send a request</h3><p>Share your contact details, locality and the service you are looking for.</p></article>
          <article><small>02</small><span><CalendarDays/></span><h3>Discuss availability</h3><p>Our team contacts you to understand your needs and discuss a suitable visit time.</p></article>
          <article><small>03</small><span><HeartPulse/></span><h3>Begin your care</h3><p>Your physiotherapist assesses your needs and discusses an appropriate plan.</p></article>
        </div>
        <div className="process-cta"><b>Ready to take the first step?</b><button className="btn btn-dark" onClick={openBooking}>Request a home visit <ArrowUpRight size={16}/></button></div>
      </section>

      <section className="section faq" id="faq">
        <div className="faq-heading"><div className="eyebrow">GOOD TO KNOW</div><h2>Questions,<br/><em>answered.</em></h2><p>A few things you may want to know before requesting a visit.</p></div>
        <div className="faq-list">{faqs.map(([q,a],i)=><article className={faq===i?'faq-item active':'faq-item'} key={q}><button onClick={()=>setFaq(faq===i?-1:i)} aria-expanded={faq===i}>{q}<ChevronDown size={19}/></button>{faq===i&&<p>{a}</p>}</article>)}</div>
      </section>

      <section className="closing"><div><div className="eyebrow light">YOUR NEXT STEP STARTS HERE</div><h2>Let’s make movement<br/><em>part of your progress.</em></h2><p>Tell us what support you are looking for. We’ll be in touch to discuss your home visit.</p></div><button className="btn btn-light btn-lg" onClick={openBooking}>Request an appointment <ArrowUpRight size={18}/></button><div className="closing-ring"/></section>
    </main>

    <footer className="footer"><a className="brand brand-logo footer-logo" href="#home" aria-label="MoveUp Physiotherapy home"><img src={moveupLogo} alt="MoveUp Physiotherapy" /></a><p>Home-visit physiotherapy, centred on you.</p><small>© {new Date().getFullYear()} MoveUp Physiotherapy · <a href="#privacy">Privacy</a> · <a href="#terms">Terms</a> · <a href="#admin" className="admin-entry-link">Admin</a></small></footer>

    {booking&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)setBooking(false)}}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="booking-title"><button className="modal-close" onClick={()=>!busy&&setBooking(false)} aria-label="Close"><X/></button><div className="eyebrow">MOVEUP HOME VISIT</div><h2 id="booking-title">Let’s talk about your care.</h2><p className="modal-intro">Share a few details and our team will contact you to discuss availability. This is an appointment request, not a confirmed booking.</p>
      <form onSubmit={submit}><div className="form-grid">
        <label>Full name<input required name="name" value={form.name} onChange={change} placeholder="Your full name" minLength={2} maxLength={100} autoComplete="name"/></label>
        <label>Phone number<input required name="phone" type="tel" value={form.phone} onChange={change} placeholder="Mobile number" maxLength={20} autoComplete="tel"/></label>
        <label className="wide">Area / locality<input required name="area" value={form.area} onChange={change} placeholder="e.g. Motera, Ahmedabad" minLength={2} maxLength={120}/></label>
        <label className="wide">Service required<select required name="service" value={form.service} onChange={change}><option value="">Choose a service</option>{services.map(s=><option key={s.title}>{s.title}</option>)}</select></label>
        <label className="wide">Preferred date (optional)<input type="date" name="preferredDate" value={form.preferredDate} onChange={change} min={new Date().toISOString().slice(0,10)}/></label>
        <label className="wide">Brief note (optional)<textarea name="notes" value={form.notes} onChange={change} maxLength={1000} rows={3} placeholder="Briefly describe the support you are looking for"/></label>
      </div>
      <label className="consent"><input type="checkbox" name="whatsappConsent" checked={form.whatsappConsent} onChange={change}/><span>I agree to be contacted on WhatsApp about this appointment request.</span></label>
      <button className="btn btn-dark submit" disabled={busy}>{busy?'Sending request…':'Submit appointment request'} <ArrowUpRight size={17}/></button>
      {message&&<p className={`form-message ${messageType}`} role="status" aria-live="polite">{messageType==='success'&&<CheckCircle2 size={17}/>} {message}</p>}
      <p className="privacy"><ShieldCheck size={14}/> Your details are used to respond to this request. Please avoid entering sensitive medical information in this form. See our <a href="#privacy" target="_blank" rel="noreferrer">Privacy Policy</a> and <a href="#terms" target="_blank" rel="noreferrer">Terms</a>.</p>
      </form></section></div>}
  </div>
}
