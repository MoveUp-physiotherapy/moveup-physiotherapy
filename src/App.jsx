import { useState } from 'react'
import { Activity, ArrowUpRight, CalendarDays, CheckCircle2, ClipboardList, HeartPulse, Menu, ShieldCheck, Users, X } from 'lucide-react'
import { isSupabaseConfigured, supabase } from './lib/supabase'

const services = [
  ['Musculoskeletal physiotherapy', 'Assessment and rehabilitation for back, neck, joint and muscle conditions.'],
  ['Post-operative rehabilitation', 'Structured recovery following orthopaedic and other surgeries.'],
  ['Neurological rehabilitation', 'Individualised movement and functional rehabilitation at home.'],
  ['Sports physiotherapy', 'Injury management, return-to-sport planning and performance support.']
]

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [bookingOpen, setBookingOpen] = useState(false)
  const [form, setForm] = useState({ name: '', phone: '', area: '', service: '', preferredDate: '', notes: '' })
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function submitBooking(e) {
    e.preventDefault()
    setMessage('')
    if (!isSupabaseConfigured || !supabase) {
      setMessage('The booking system is not connected yet. Please contact MoveUp directly while setup is completed.')
      return
    }
    setSubmitting(true)
    // Booking writes remain disabled until authenticated booking policies and validation are installed.
    setSubmitting(false)
    setMessage('The database connection is configured, but online booking is not activated yet. We are completing the secure booking workflow.')
  }

  return <div>
    <header className="header">
      <a className="brand" href="#"><span className="brand-mark">M</span><span><b>move<span>up</span></b><small>PHYSIOTHERAPY &amp; REHABILITATION</small></span></a>
      <button className="menu-toggle" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle navigation">{menuOpen ? <X/> : <Menu/>}</button>
      <nav className={menuOpen ? 'nav open' : 'nav'}>
        <a href="#services" onClick={() => setMenuOpen(false)}>Services</a>
        <a href="#how" onClick={() => setMenuOpen(false)}>How it works</a>
        <a href="#approach" onClick={() => setMenuOpen(false)}>Our approach</a>
        <a href="#contact" onClick={() => setMenuOpen(false)}>Contact</a>
        <button className="button button-dark nav-cta" onClick={() => setBookingOpen(true)}>Request a home visit <ArrowUpRight size={16}/></button>
      </nav>
    </header>

    <main>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow"><span/> PHYSIOTHERAPY THAT COMES TO YOU</p>
          <h1>Move better.<br/><em>Live stronger.</em></h1>
          <p className="hero-text">Personalised physiotherapy and rehabilitation, delivered where you feel most comfortable — at home.</p>
          <div className="hero-actions"><button className="button button-dark" onClick={() => setBookingOpen(true)}>Book a home visit <ArrowUpRight size={17}/></button><a className="text-link" href="#services">Explore our services <span>→</span></a></div>
          <div className="trust-row"><span><ShieldCheck size={16}/> Individualised care</span><span><HeartPulse size={16}/> Goal-led rehabilitation</span></div>
        </div>
        <div className="hero-art" aria-label="MoveUp rehabilitation illustration">
          <div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="orbit orbit-three"/>
          <div className="person"><div className="head"/><div className="body"/><div className="arm"/></div>
          <div className="float-card card-one"><span>✳</span><div><b>Care, on your terms</b><small>At-home rehabilitation</small></div></div>
          <div className="float-card card-two"><span>✓</span><div><b>Progress with purpose</b><small>Personalised treatment plans</small></div></div>
          <div className="side-note">MOVE WITH CONFIDENCE · MOVE WITH CONFIDENCE</div>
        </div>
      </section>

      <section className="section services" id="services">
        <div className="section-heading"><p className="eyebrow">WHAT WE HELP WITH</p><h2>Care shaped around<br/>your recovery.</h2><p>Home-based physiotherapy with a clear assessment, practical plan and ongoing review.</p></div>
        <div className="service-grid">{services.map(([title, desc], i) => <article className="service-card" key={title}><div className="service-icon"><Activity/></div><small>0{i+1}</small><h3>{title}</h3><p>{desc}</p></article>)}</div>
      </section>

      <section className="how section" id="how"><div><p className="eyebrow">HOW IT WORKS</p><h2>Professional care,<br/>where you live.</h2></div><div className="steps"><p><b>01</b><span><strong>Request a visit</strong><small>Tell us what support you need and where you are located.</small></span></p><p><b>02</b><span><strong>Get matched</strong><small>MoveUp coordinates a suitable physiotherapist for your needs.</small></span></p><p><b>03</b><span><strong>Start your plan</strong><small>Your physiotherapist assesses, plans and reviews your rehabilitation.</small></span></p></div></section>

      <section className="approach section" id="approach"><div className="approach-icon"><ClipboardList size={34}/></div><p className="eyebrow">OUR APPROACH</p><h2>Assessment first.<br/><em>Progress always.</em></h2><p>We focus on understanding your goals, documenting your progress and adapting your rehabilitation plan as your needs change.</p></section>

      <section className="contact section" id="contact"><div><p className="eyebrow">GET IN TOUCH</p><h2>Let's plan your<br/>next step.</h2><p>Contact MoveUp to discuss home-visit physiotherapy availability in your area.</p></div><button className="button button-light" onClick={() => setBookingOpen(true)}>Request a home visit <ArrowUpRight size={16}/></button></section>
    </main>

    <footer><a className="brand footer-brand" href="#"><span className="brand-mark">M</span><span><b>move<span>up</span></b><small>PHYSIOTHERAPY &amp; REHABILITATION</small></span></a><p>© {new Date().getFullYear()} MoveUp Physiotherapy. All rights reserved.</p><span className="footer-note"><Users size={15}/> Home-visit care</span></footer>

    {bookingOpen && <div className="modal-backdrop" onClick={() => setBookingOpen(false)}><div className="modal" onClick={e => e.stopPropagation()}><button className="modal-close" onClick={() => setBookingOpen(false)} aria-label="Close"><X/></button><p className="eyebrow">MOVEUP HOME VISIT</p><h2>Request an appointment</h2><p className="modal-intro">Share your contact details and preferred visit information. This demonstration form does not yet submit or store patient data.</p><form onSubmit={submitBooking}><label>Full name<input required value={form.name} onChange={e => setForm({...form, name:e.target.value})} placeholder="Your name"/></label><label>Phone number<input required value={form.phone} onChange={e => setForm({...form, phone:e.target.value})} placeholder="Mobile number"/></label><label>Area / locality<input required value={form.area} onChange={e => setForm({...form, area:e.target.value})} placeholder="Your area"/></label><label>Service required<select value={form.service} onChange={e => setForm({...form, service:e.target.value})}><option value="">Select a service</option>{services.map(([s]) => <option key={s}>{s}</option>)}</select></label><label>Preferred date<input type="date" value={form.preferredDate} onChange={e => setForm({...form, preferredDate:e.target.value})}/></label><label>Brief note (optional)<textarea value={form.notes} onChange={e => setForm({...form, notes:e.target.value})} placeholder="Tell us briefly what support you are looking for"/></label><button className="button button-dark submit-button" disabled={submitting}>{submitting ? 'Please wait…' : 'Send request'} <ArrowUpRight size={16}/></button>{message && <p className="form-message">{message}</p>}</form></div></div>}
  </div>
}
