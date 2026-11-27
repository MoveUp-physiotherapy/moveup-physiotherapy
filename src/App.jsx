
import { useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  ClipboardList,
  HeartPulse,
  Menu,
  ShieldCheck,
  Users,
  X,
  CheckCircle2
} from 'lucide-react'
import { isSupabaseConfigured, supabase } from './lib/supabase'

const services = [
  ['Musculoskeletal physiotherapy', 'Assessment and rehabilitation for back, neck, joint and muscle conditions.'],
  ['Post-operative rehabilitation', 'Structured recovery following orthopaedic and other surgeries.'],
  ['Neurological rehabilitation', 'Individualised movement and functional rehabilitation at home.'],
  ['Sports physiotherapy', 'Injury management, return-to-sport planning and performance support.']
]

const initialForm = {
  name: '',
  phone: '',
  area: '',
  service: '',
  preferredDate: '',
  notes: ''
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [bookingOpen, setBookingOpen] = useState(false)
  const [form, setForm] = useState(initialForm)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('')
  const [submitting, setSubmitting] = useState(false)

  function updateForm(e) {
    const { name, value } = e.target
    setForm(prev => ({ ...prev, [name]: value }))
  }

  async function submitBooking(e) {
    e.preventDefault()
    setMessage('')
    setMessageType('')

    if (!isSupabaseConfigured || !supabase) {
      setMessage('Booking service is temporarily unavailable. Please contact MoveUp directly.')
      setMessageType('error')
      return
    }

    const patientName = form.name.trim()
    const phone = form.phone.trim()
    const area = form.area.trim()
    const service = form.service
    const notes = form.notes.trim()

    // Client-side validation
    if (patientName.length < 2 || patientName.length > 100) {
      setMessage('Please enter a name between 2 and 100 characters.')
      setMessageType('error')
      return
    }

    if (
      phone.length < 7 ||
      phone.length > 20 ||
      !/^[+\d\s()-]+$/.test(phone) ||
      (phone.match(/\d/g) || []).length < 7 ||
      (phone.match(/\d/g) || []).length > 15
    ) {
      setMessage('Please enter a valid phone number.')
      setMessageType('error')
      return
    }

    if (area.length < 2 || area.length > 120) {
      setMessage('Please enter a valid area or locality.')
      setMessageType('error')
      return
    }

    if (!services.some(([title]) => title === service)) {
      setMessage('Please select a valid physiotherapy service.')
      setMessageType('error')
      return
    }

    if (notes.length > 1000) {
      setMessage('Your note must not exceed 1000 characters.')
      setMessageType('error')
      return
    }

    setSubmitting(true)

    try {
      const { error } = await supabase
        .from('booking_requests')
        .insert({
          patient_name: patientName,
          phone,
          area,
          service,
          preferred_date: form.preferredDate || null,
          notes: notes || null
        })

      if (error) throw error

      setForm(initialForm)
      setMessage(
        'Your appointment request has been received successfully. Our MoveUp team will contact you to discuss availability.'
      )
      setMessageType('success')

    } catch (error) {
      console.error('MoveUp booking submission error:', error)

      setMessage(
        'We could not submit your request right now. Please try again or contact MoveUp directly.'
      )
      setMessageType('error')

    } finally {
      setSubmitting(false)
    }
  }

  return <div>
    <header className="header">
      <a className="brand" href="#">
        <span className="brand-mark">M</span>
        <span>
          <b>move<span>up</span></b>
          <small>PHYSIOTHERAPY &amp; REHABILITATION</small>
        </span>
      </a>

      <button
        className="menu-toggle"
        onClick={() => setMenuOpen(!menuOpen)}
        aria-label="Toggle navigation"
      >
        {menuOpen ? <X /> : <Menu />}
      </button>

      <nav className={menuOpen ? 'nav open' : 'nav'}>
        <a href="#services" onClick={() => setMenuOpen(false)}>Services</a>
        <a href="#how" onClick={() => setMenuOpen(false)}>How it works</a>
        <a href="#approach" onClick={() => setMenuOpen(false)}>Our approach</a>
        <a href="#contact" onClick={() => setMenuOpen(false)}>Contact</a>

        <button
          className="button button-dark nav-cta"
          onClick={() => setBookingOpen(true)}
        >
          Request a home visit <ArrowUpRight size={16} />
        </button>
      </nav>
    </header>

    <main>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow"><span /> PHYSIOTHERAPY THAT COMES TO YOU</p>

          <h1>Move better.<br /><em>Live stronger.</em></h1>

          <p className="hero-text">
            Personalised physiotherapy and rehabilitation, delivered where
            you feel most comfortable — at home.
          </p>

          <div className="hero-actions">
            <button
              className="button button-dark"
              onClick={() => setBookingOpen(true)}
            >
              Book a home visit <ArrowUpRight size={17} />
            </button>

            <a className="text-link" href="#services">
              Explore our services <span>→</span>
            </a>
          </div>

          <div className="trust-row">
            <span><ShieldCheck size={16} /> Individualised care</span>
            <span><HeartPulse size={16} /> Goal-led rehabilitation</span>
          </div>
        </div>

        <div className="hero-art" aria-label="MoveUp rehabilitation illustration">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="orbit orbit-three" />

          <div className="person">
            <div className="head" />
            <div className="body" />
            <div className="arm" />
          </div>

          <div className="float-card card-one">
            <span>✳</span>
            <div>
              <b>Care, on your terms</b>
              <small>At-home rehabilitation</small>
            </div>
          </div>

          <div className="float-card card-two">
            <span>✓</span>
            <div>
              <b>Progress with purpose</b>
              <small>Personalised treatment plans</small>
            </div>
          </div>

          <div className="side-note">
            MOVE WITH CONFIDENCE · MOVE WITH CONFIDENCE
          </div>
        </div>
      </section>

      <section className="section services" id="services">
        <div className="section-heading">
          <p className="eyebrow">WHAT WE HELP WITH</p>
          <h2>Care shaped around<br />your recovery.</h2>
          <p>
            Home-based physiotherapy with a clear assessment,
            practical plan and ongoing review.
          </p>
        </div>

        <div className="service-grid">
          {services.map(([title, desc], i) => (
            <article className="service-card" key={title}>
              <div className="service-icon"><Activity /></div>
              <small>0{i + 1}</small>
              <h3>{title}</h3>
              <p>{desc}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="how section" id="how">
        <div>
          <p className="eyebrow">HOW IT WORKS</p>
          <h2>Professional care,<br />where you live.</h2>
        </div>

        <div className="steps">
          <p>
            <b>01</b>
            <span>
              <strong>Request a visit</strong>
              <small>Tell us what support you need and where you are located.</small>
            </span>
          </p>

          <p>
            <b>02</b>
            <span>
              <strong>Get matched</strong>
              <small>MoveUp coordinates a suitable physiotherapist for your needs.</small>
            </span>
          </p>

          <p>
            <b>03</b>
            <span>
              <strong>Start your plan</strong>
              <small>Your physiotherapist assesses, plans and reviews your rehabilitation.</small>
            </span>
          </p>
        </div>
      </section>

      <section className="approach section" id="approach">
        <div className="approach-icon"><ClipboardList size={34} /></div>
        <p className="eyebrow">OUR APPROACH</p>
        <h2>Assessment first.<br /><em>Progress always.</em></h2>
        <p>
          We focus on understanding your goals, documenting your progress
          and adapting your rehabilitation plan as your needs change.
        </p>
      </section>

      <section className="contact section" id="contact">
        <div>
          <p className="eyebrow">GET IN TOUCH</p>
          <h2>Let's plan your<br />next step.</h2>
          <p>
            Contact MoveUp to discuss home-visit physiotherapy availability
            in your area.
          </p>
        </div>

        <button
          className="button button-light"
          onClick={() => setBookingOpen(true)}
        >
          Request a home visit <ArrowUpRight size={16} />
        </button>
      </section>
    </main>

    <footer>
      <a className="brand footer-brand" href="#">
        <span className="brand-mark">M</span>
        <span>
          <b>move<span>up</span></b>
          <small>PHYSIOTHERAPY &amp; REHABILITATION</small>
        </span>
      </a>

      <p>© {new Date().getFullYear()} MoveUp Physiotherapy. All rights reserved.</p>

      <span className="footer-note">
        <Users size={15} /> Home-visit care
      </span>
    </footer>

    {bookingOpen && (
      <div
        className="modal-backdrop"
        onClick={() => setBookingOpen(false)}
      >
        <div
          className="modal"
          onClick={e => e.stopPropagation()}
        >
          <button
            className="modal-close"
            onClick={() => setBookingOpen(false)}
            aria-label="Close"
          >
            <X />
          </button>

          <p className="eyebrow">MOVEUP HOME VISIT</p>
          <h2>Request an appointment</h2>

          <p className="modal-intro">
            Share your contact details and preferred visit information.
            Our team will contact you to discuss availability.
          </p>

          <form onSubmit={submitBooking}>
            <label>
              Full name
              <input
                required
                name="name"
                value={form.name}
                onChange={updateForm}
                placeholder="Your name"
                minLength={2}
                maxLength={100}
                autoComplete="name"
              />
            </label>

            <label>
              Phone number
              <input
                required
                name="phone"
                type="tel"
                value={form.phone}
                onChange={updateForm}
                placeholder="Mobile number"
                maxLength={20}
                autoComplete="tel"
              />
            </label>

            <label>
              Area / locality
              <input
                required
                name="area"
                value={form.area}
                onChange={updateForm}
                placeholder="Your area"
                minLength={2}
                maxLength={120}
                autoComplete="address-level2"
              />
            </label>

            <label>
              Service required
              <select
                required
                name="service"
                value={form.service}
                onChange={updateForm}
              >
                <option value="">Select a service</option>
                {services.map(([title]) => (
                  <option key={title} value={title}>{title}</option>
                ))}
              </select>
            </label>

            <label>
              Preferred date
              <input
                type="date"
                name="preferredDate"
                value={form.preferredDate}
                onChange={updateForm}
              />
            </label>

            <label>
              Brief note (optional)
              <textarea
                name="notes"
                value={form.notes}
                onChange={updateForm}
                placeholder="Tell us briefly what support you are looking for"
                maxLength={1000}
              />
            </label>

            <button
              className="button button-dark submit-button"
              disabled={submitting}
            >
              {submitting ? 'Submitting request…' : 'Send request'}
              <ArrowUpRight size={16} />
            </button>

            {message && (
              <p
                className="form-message"
                role="status"
                aria-live="polite"
              >
                {messageType === 'success' && <CheckCircle2 size={17} />}
                {message}
              </p>
            )}
          </form>
        </div>
      </div>
    )}
  </div>
}
