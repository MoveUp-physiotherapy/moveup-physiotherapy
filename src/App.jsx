import { useEffect, useMemo, useState } from 'react'
import AdminDashboard from './AdminDashboard'
import LegalPage from './LegalPages'
import moveupLogo from './moveup-logo.png'
import {
  Activity, ArrowRight, ArrowUpRight, Check, CheckCircle2,
  ChevronDown, HeartPulse, House, MapPin, Menu, Search, ShieldCheck,
  Users, X, Dumbbell, Footprints
} from 'lucide-react'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import './styles.css'
import './homepage-v2.css'

const services = [
  {
    id: 'msk',
    icon: Activity,
    title: 'Musculoskeletal physiotherapy',
    short: 'For pain, stiffness and movement problems that make everyday activities harder.',
    description: 'A focused assessment of how you move, what aggravates your symptoms and what you want to get back to. Your plan is built around practical goals and reviewed as you progress.',
    image: 'https://images.pexels.com/photos/31234755/pexels-photo-31234755.jpeg?cs=srgb&dl=pexels-andrea-prochilo-3062027-31234755.jpg&fm=jpg',
    alt: 'Physiotherapist working with a patient during a rehabilitation session',
    conditions: ['Back pain', 'Neck pain', 'Shoulder pain', 'Knee pain', 'Hip and joint pain', 'Sciatica', 'Muscle and tendon injuries']
  },
  {
    id: 'postop',
    icon: HeartPulse,
    title: 'Post-operative rehabilitation',
    short: 'A structured return to movement after orthopaedic surgery or injury.',
    description: 'Rehabilitation is planned around your procedure, current function and the instructions from your surgical team. Progression is adjusted to your recovery and tolerance.',
    image: 'https://images.pexels.com/photos/20860582/pexels-photo-20860582.jpeg?cs=srgb&dl=pexels-funkcines-terapijos-centras-927573878-20860582.jpg&fm=jpg',
    alt: 'Physiotherapist assisting a patient with a lower-limb movement exercise',
    conditions: ['Knee or hip replacement', 'ACL and ligament surgery', 'Fracture rehabilitation', 'Orthopaedic surgery', 'Post-injury mobility']
  },
  {
    id: 'neuro',
    icon: Users,
    title: 'Neurological rehabilitation',
    short: 'Support for movement, balance and daily function after neurological conditions.',
    description: 'Care focuses on the activities that matter to you: transfers, standing, walking, balance and practical tasks at home. Goals and progression are individualised.',
    image: 'https://images.pexels.com/photos/7551611/pexels-photo-7551611.jpeg?cs=srgb&dl=pexels-kampus-7551611.jpg&fm=jpg',
    alt: 'Older adult practising a supported movement exercise at home',
    conditions: ['Stroke rehabilitation', 'Walking and balance difficulties', 'Reduced mobility', 'Functional movement retraining']
  },
  {
    id: 'sports',
    icon: Dumbbell,
    title: 'Sports physiotherapy',
    short: 'Rehabilitation that helps you return to training, sport and the activities you enjoy.',
    description: 'From injury assessment to progressive strength, movement and return-to-sport preparation, the focus stays on the demands of your sport and your current capacity.',
    image: 'https://images.pexels.com/photos/34085834/pexels-photo-34085834.jpeg?cs=srgb&dl=pexels-olliecraig1-34085834.jpg&fm=jpg',
    alt: 'Sports therapist assisting an injured football player on the field',
    conditions: ['Sports injuries', 'Running-related pain', 'Muscle strains', 'Ligament injuries', 'Return-to-sport preparation', 'Strength and conditioning']
  }
]

const faqItems = [
  {
    q: 'How does a home visit work?',
    a: 'Send a request with your phone number, locality and the service you need. The MoveUp team will contact you to understand what support you are looking for, check availability and agree a suitable time before the visit is confirmed.'
  },
  {
    q: 'Which areas do you cover?',
    a: 'MoveUp provides home-visit physiotherapy in Ahmedabad. Share your area or locality in the availability form and the team will confirm whether a visit can be arranged there.'
  },
  {
    q: 'Does submitting the form confirm my appointment?',
    a: 'No. The form sends an appointment request only. Your visit is confirmed after the team contacts you and agrees the date and time with you.'
  },
  {
    q: 'What should I keep ready for the first visit?',
    a: 'Wear comfortable clothing that allows you to move. Keep relevant scans, reports, discharge papers or your surgeon’s instructions nearby if you have them. A clear space around a chair or bed is usually helpful; the team can tell you if anything specific is needed.'
  },
  {
    q: 'Do I need exercise machines or gym equipment at home?',
    a: 'No home gym is expected. Your physiotherapist will consider the space and resources available and explain whether any simple equipment or household items may be useful for your programme.'
  },
  {
    q: 'Do I need a doctor’s referral?',
    a: 'You can contact MoveUp directly to discuss a physiotherapy request. Depending on your symptoms, medical history or recent surgery, the team may ask for relevant medical documents or recommend that you speak with your doctor before starting.'
  },
  {
    q: 'How much does a session cost?',
    a: 'The session fee will be discussed with you before the first treatment session. Please ask the team to confirm the applicable fee and any other terms before you agree to a visit.'
  },
  {
    q: 'Can I change or cancel a visit?',
    a: 'Contact the MoveUp team as early as possible if your plans change. The team will explain the available rescheduling options and any applicable cancellation terms when confirming your appointment.'
  }
]

const finderChoices = [
  { id: 'pain', icon: Activity, title: 'Pain or stiffness', detail: 'Back, neck, shoulder, knee or joint concerns', service: 'Musculoskeletal physiotherapy' },
  { id: 'surgery', icon: HeartPulse, title: 'Recovery after surgery', detail: 'A planned return to movement after an operation', service: 'Post-operative rehabilitation' },
  { id: 'mobility', icon: Footprints, title: 'Balance, walking or mobility', detail: 'Movement and daily function affected by a neurological condition', service: 'Neurological rehabilitation' },
  { id: 'sport', icon: Dumbbell, title: 'Sports or training injury', detail: 'Getting back to training, sport or active movement', service: 'Sports physiotherapy' }
]

const blankForm = { name: '', phone: '', area: '', service: '', preferredDate: '', notes: '', whatsappConsent: false }
const localDate = () => {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [bookingOpen, setBookingOpen] = useState(false)
  const [form, setForm] = useState(blankForm)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('')
  const [busy, setBusy] = useState(false)
  const [openFaq, setOpenFaq] = useState(0)
  const [hash, setHash] = useState(window.location.hash)
  const [quickArea, setQuickArea] = useState('')
  const [quickService, setQuickService] = useState('')
  const [quickError, setQuickError] = useState('')
  const [serviceSearch, setServiceSearch] = useState('')
  const [serviceFilter, setServiceFilter] = useState('all')
  const [finderChoice, setFinderChoice] = useState(null)

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    navigator.serviceWorker.register('/service-worker.js', { scope: '/' })
      .catch(error => console.warn('MoveUp offline shell could not be installed:', error))
  }, [])

  useEffect(() => {
    const syncRoute = () => {
      setHash(window.location.hash)
      setMenuOpen(false)
      if (window.location.hash === '#privacy' || window.location.hash === '#terms') window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', syncRoute)
    return () => window.removeEventListener('hashchange', syncRoute)
  }, [])

  useEffect(() => {
    if (!bookingOpen) return
    const onKeyDown = e => { if (e.key === 'Escape' && !busy) setBookingOpen(false) }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [bookingOpen, busy])

  const filteredServices = useMemo(() => services.filter(item => {
    const matchesQuery = [item.title, item.short, item.description, ...item.conditions].join(' ').toLowerCase().includes(serviceSearch.toLowerCase())
    const matchesFilter = serviceFilter === 'all' || item.id === serviceFilter
    return matchesQuery && matchesFilter
  }), [serviceSearch, serviceFilter])

  const finderResult = finderChoices.find(item => item.id === finderChoice)
  const faqDescription = 'Answers to the questions people commonly ask before arranging physiotherapy at home.'

  if (hash === '#admin') return <AdminDashboard />
  if (hash === '#privacy') return <LegalPage kind="privacy" />
  if (hash === '#terms') return <LegalPage kind="terms" />

  function openBooking(prefill = {}) {
    setMessage('')
    setMessageType('')
    setForm({ ...blankForm, area: prefill.area || '', service: prefill.service || '' })
    setBookingOpen(true)
    setMenuOpen(false)
  }

  function changeForm(e) {
    const { name, value, type, checked } = e.target
    setForm(current => ({ ...current, [name]: type === 'checkbox' ? checked : value }))
  }

  function startAvailabilityCheck(e) {
    e.preventDefault()
    setQuickError('')
    if (!quickArea.trim()) { setQuickError('Enter your area or locality to continue.'); return }
    if (!quickService) { setQuickError('Choose the service you need.'); return }
    openBooking({ area: quickArea.trim(), service: quickService })
  }

  async function submitBooking(e) {
    e.preventDefault()
    setMessage('')
    if (!isSupabaseConfigured || !supabase) {
      setMessageType('error')
      setMessage('The booking service is temporarily unavailable. Please contact MoveUp directly.')
      return
    }

    const name = form.name.trim()
    const phone = form.phone.trim()
    const area = form.area.trim()
    const notes = form.notes.trim()
    const digits = (phone.match(/\d/g) || []).length

    if (name.length < 2 || name.length > 100) { setMessageType('error'); setMessage('Please enter a valid name.'); return }
    if (phone.length < 7 || phone.length > 20 || !/^[+\d\s()-]+$/.test(phone) || digits < 7 || digits > 15) { setMessageType('error'); setMessage('Please enter a valid phone number.'); return }
    if (area.length < 2 || area.length > 120) { setMessageType('error'); setMessage('Please enter a valid area or locality.'); return }
    if (!services.some(item => item.title === form.service)) { setMessageType('error'); setMessage('Please choose one of the listed services.'); return }
    if (notes.length > 1000) { setMessageType('error'); setMessage('Your note must not exceed 1000 characters.'); return }

    setBusy(true)
    try {
      const { error } = await supabase.from('booking_requests').insert({
        patient_name: name,
        phone,
        area,
        service: form.service,
        preferred_date: form.preferredDate || null,
        notes: notes || null,
        whatsapp_consent: form.whatsappConsent
      })
      if (error) throw error
      setForm(blankForm)
      setMessageType('success')
      setMessage('Your request has been received. The MoveUp team will contact you to discuss availability. This is not yet a confirmed appointment.')
    } catch (error) {
      console.error('MoveUp booking submission error:', error)
      setMessageType('error')
      setMessage('We could not submit your request right now. Please try again shortly.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="mu-site">
    <div className="mu-utility"><span>MOVEUP PHYSIOTHERAPY</span><span>Home-visit physiotherapy in Ahmedabad</span><a href="#faq">Questions? Start here <ArrowUpRight size={13}/></a></div>

    <header className="mu-header">
      <a className="mu-brand" href="#home" aria-label="MoveUp Physiotherapy home">
        <img src={moveupLogo} alt="MoveUp Physiotherapy"/>
      </a>
      <button className="mu-menu-toggle" type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)}>
        {menuOpen ? <X size={22}/> : <Menu size={22}/>}
      </button>
      <nav className={menuOpen ? 'mu-nav is-open' : 'mu-nav'} aria-label="Main navigation">
        <a href="#services" onClick={() => setMenuOpen(false)}>Services</a>
        <a href="#conditions" onClick={() => setMenuOpen(false)}>Conditions</a>
        <a href="#first-visit" onClick={() => setMenuOpen(false)}>Your first visit</a>
        <a href="#about" onClick={() => setMenuOpen(false)}>Our approach</a>
        <a href="#faq" onClick={() => setMenuOpen(false)}>FAQs</a>
        <button className="mu-button mu-button-dark mu-nav-cta" type="button" onClick={() => openBooking()}>Check availability <ArrowUpRight size={16}/></button>
      </nav>
    </header>

    <main id="home">
      <section className="mu-hero">
        <div className="mu-hero-copy">
          <div className="mu-eyebrow"><span/> PHYSIOTHERAPY, AT YOUR PLACE</div>
          <h1>Recovery that<br/><em>comes to you.</em></h1>
          <p className="mu-hero-lead">Personalised home-visit physiotherapy for pain, injury, post-operative recovery and better everyday movement.</p>
          <div className="mu-hero-actions">
            <button className="mu-button mu-button-dark mu-button-large" type="button" onClick={() => openBooking()}>Request a home visit <ArrowUpRight size={18}/></button>
            <a className="mu-text-link" href="#services">Explore our services <ArrowRight size={17}/></a>
          </div>
          <div className="mu-hero-notes">
            <span><Check size={15}/> Care shaped around your goals</span>
            <span><Check size={15}/> At-home appointments in Ahmedabad</span>
          </div>
        </div>
        <div className="mu-hero-media">
          <img src="https://images.pexels.com/photos/7551611/pexels-photo-7551611.jpeg?cs=srgb&dl=pexels-kampus-7551611.jpg&fm=jpg" alt="An older adult practising supported movement at home"/>
          <div className="mu-photo-note"><span className="mu-photo-dot"/> Movement support, in a familiar space</div>
          <div className="mu-hero-stamp"><House size={20}/><span>Care at home<br/><small>Built around daily life</small></span></div>
          <span className="mu-photo-caption">ILLUSTRATIVE PHOTOGRAPHY</span>
        </div>
      </section>

      <section className="mu-availability-wrap" aria-label="Check home visit availability">
        <form className="mu-availability" onSubmit={startAvailabilityCheck}>
          <div className="mu-availability-intro"><span className="mu-availability-icon"><MapPin size={19}/></span><div><strong>Check home-visit availability</strong><small>Tell us where you are and what support you need.</small></div></div>
          <label className="mu-quick-field"><span>Your area or locality</span><input value={quickArea} onChange={e => setQuickArea(e.target.value)} placeholder="Enter your area in Ahmedabad" autoComplete="address-level2"/></label>
          <label className="mu-quick-field"><span>Service</span><select value={quickService} onChange={e => setQuickService(e.target.value)}><option value="">Choose a service</option>{services.map(item => <option key={item.id} value={item.title}>{item.title}</option>)}</select></label>
          <button className="mu-button mu-button-dark" type="submit">Check availability <ArrowUpRight size={16}/></button>
          {quickError && <p className="mu-quick-error" role="alert">{quickError}</p>}
        </form>
        <p className="mu-availability-note">Your request is reviewed by our team. We’ll confirm whether a visit can be arranged in your area.</p>
      </section>

      <section className="mu-intro-band" id="about">
        <div className="mu-intro-kicker">A MORE PERSONAL WAY TO REHABILITATE</div>
        <div className="mu-intro-grid">
          <h2>Care should fit<br/>into <em>your life.</em></h2>
          <p>Getting to a clinic is not always easy. At MoveUp, home visits make it possible to work on movement and function in the place where much of everyday life happens — your home. The plan starts with understanding you, your routine and the goals that matter.</p>
        </div>
      </section>

      <section className="mu-section mu-services-section" id="services">
        <div className="mu-section-heading">
          <div><div className="mu-eyebrow"><span/> HOW WE CAN HELP</div><h2>Find the care<br/><em>that fits your needs.</em></h2></div>
          <p>Start with the concern that brought you here. Each service begins with an assessment and a plan shaped around your needs and goals.</p>
        </div>

        <div className="mu-service-tools">
          <label className="mu-service-search"><Search size={18}/><input value={serviceSearch} onChange={e => setServiceSearch(e.target.value)} placeholder="Search a service or condition" aria-label="Search services and conditions"/></label>
          <div className="mu-filter-chips" aria-label="Filter services">
            {[['all','All services'],['msk','Pain & joints'],['postop','After surgery'],['neuro','Movement & mobility'],['sports','Sport & performance']].map(([id,label]) => <button type="button" key={id} className={serviceFilter===id?'active':''} onClick={() => setServiceFilter(id)}>{label}</button>)}
          </div>
        </div>

        <div className="mu-service-grid">
          {filteredServices.map((item,index) => {
            const Icon = item.icon
            return <article className="mu-service-card" key={item.id}>
              <div className="mu-service-image"><img src={item.image} alt={item.alt} loading="lazy"/><span>0{index+1}</span></div>
              <div className="mu-service-content">
                <div className="mu-service-icon"><Icon size={20}/></div>
                <h3>{item.title}</h3>
                <p>{item.short}</p>
                <details className="mu-service-details"><summary>Explore this service <ArrowUpRight size={15}/></summary><div><p>{item.description}</p><strong>Common areas of support</strong><ul>{item.conditions.map(condition=><li key={condition}>{condition}</li>)}</ul></div></details>
                <button type="button" className="mu-inline-link" onClick={() => openBooking({ service: item.title })}>Enquire about this service <ArrowRight size={16}/></button>
              </div>
            </article>
          })}
          {!filteredServices.length && <div className="mu-no-results"><strong>No matching service found.</strong><span>Try another term or contact the team to discuss your concern.</span><button type="button" className="mu-text-link" onClick={() => {setServiceSearch('');setServiceFilter('all')}}>Clear search</button></div>}
        </div>
        <p className="mu-service-disclaimer">The conditions listed are examples of concerns that may be assessed. Your physiotherapist will determine whether physiotherapy is appropriate for your situation.</p>
      </section>

      <section className="mu-finder-section" id="conditions">
        <div className="mu-finder-copy">
          <div className="mu-eyebrow mu-eyebrow-light"><span/> NOT SURE WHERE TO START?</div>
          <h2>Let’s find a<br/><em>starting point.</em></h2>
          <p>Choose the description that comes closest to what you’re experiencing. This is a simple service guide, not a diagnosis.</p>
          <a className="mu-finder-secondary" href="#faq">Still unsure? Read the FAQs <ArrowRight size={16}/></a>
        </div>
        <div className="mu-finder-panel">
          <div className="mu-finder-panel-head"><span>MOVEUP SERVICE FINDER</span><small>Choose one option</small></div>
          <div className="mu-finder-options">
            {finderChoices.map(choice => {
              const Icon = choice.icon
              return <button type="button" key={choice.id} className={finderChoice===choice.id?'selected':''} onClick={() => setFinderChoice(choice.id)}>
                <span className="mu-finder-option-icon"><Icon size={19}/></span>
                <span><strong>{choice.title}</strong><small>{choice.detail}</small></span>
                <ArrowUpRight size={17}/>
              </button>
            })}
          </div>
          {finderResult && <div className="mu-finder-result" aria-live="polite"><span>YOUR STARTING POINT</span><strong>{finderResult.service}</strong><p>Share a few details and the team can discuss whether this is the right service for you.</p><button className="mu-button mu-button-paper" type="button" onClick={() => openBooking({ service: finderResult.service })}>Enquire about this service <ArrowRight size={16}/></button></div>}
        </div>
      </section>

      <section className="mu-section mu-first-visit" id="first-visit">
        <div className="mu-first-visit-image"><img src="https://images.pexels.com/photos/20860582/pexels-photo-20860582.jpeg?cs=srgb&dl=pexels-funkcines-terapijos-centras-927573878-20860582.jpg&fm=jpg" alt="A physiotherapist guiding a patient through a movement assessment" loading="lazy"/><div className="mu-image-label">YOUR FIRST VISIT, MADE CLEAR</div></div>
        <div className="mu-first-visit-copy">
          <div className="mu-eyebrow"><span/> WHAT TO EXPECT</div>
          <h2>Start with a conversation.<br/><em>Build from there.</em></h2>
          <p className="mu-section-lead">Your first visit is about understanding what is happening, what matters to you and how physiotherapy may help.</p>
          <ol className="mu-visit-steps">
            <li><span>01</span><div><strong>Talk through your concerns</strong><p>Your symptoms, health history, daily activities and recovery goals.</p></div></li>
            <li><span>02</span><div><strong>Assess movement and function</strong><p>A relevant physical assessment to understand your current abilities and limitations.</p></div></li>
            <li><span>03</span><div><strong>Agree on a clear plan</strong><p>Discuss suitable treatment, exercise and practical next steps together.</p></div></li>
            <li><span>04</span><div><strong>Review progress</strong><p>Your programme can be adjusted as your needs and function change.</p></div></li>
          </ol>
          <button type="button" className="mu-button mu-button-dark" onClick={() => openBooking()}>Arrange a first visit <ArrowUpRight size={17}/></button>
        </div>
      </section>

      <section className="mu-home-difference">
        <div className="mu-home-difference-heading"><div className="mu-eyebrow"><span/> WHY HOME VISITS</div><h2>Rehabilitation in the place<br/>you <em>live your life.</em></h2></div>
        <div className="mu-difference-grid">
          <article><span>01</span><h3>Your environment matters</h3><p>Practise relevant movements and everyday tasks in the space where you actually do them.</p></article>
          <article><span>02</span><h3>Less travel to organise</h3><p>Home visits can make it easier to access physiotherapy when commuting is difficult or inconvenient.</p></article>
          <article><span>03</span><h3>A plan with purpose</h3><p>Work towards goals that matter to you, with progress reviewed along the way.</p></article>
        </div>
      </section>

      <section className="mu-section mu-approach-section">
        <div className="mu-approach-visual">
          <div className="mu-approach-photo"><img src="https://images.pexels.com/photos/31234755/pexels-photo-31234755.jpeg?cs=srgb&dl=pexels-andrea-prochilo-3062027-31234755.jpg&fm=jpg" alt="A physiotherapist working one-to-one with a patient" loading="lazy"/></div>
          <div className="mu-approach-note"><ShieldCheck size={21}/><span><strong>Assessment-led care</strong><small>Understand · Plan · Treat · Review</small></span></div>
        </div>
        <div className="mu-approach-copy">
          <div className="mu-eyebrow"><span/> THE MOVEUP APPROACH</div>
          <h2>Not just a session.<br/><em>A plan that makes sense.</em></h2>
          <p>Physiotherapy should help you understand your problem and what you can do about it. We aim to keep the process practical, collaborative and connected to everyday movement.</p>
          <ul>
            <li><CheckCircle2 size={18}/> Listen to your concerns and goals</li>
            <li><CheckCircle2 size={18}/> Explain the assessment and plan clearly</li>
            <li><CheckCircle2 size={18}/> Build movement and exercise into daily life</li>
            <li><CheckCircle2 size={18}/> Review how you are progressing</li>
          </ul>
          <button type="button" className="mu-text-link" onClick={() => openBooking()}>Talk to MoveUp <ArrowRight size={17}/></button>
        </div>
      </section>

      <section className="mu-location-section">
        <div className="mu-location-mark"><MapPin size={26}/></div>
        <div><div className="mu-eyebrow mu-eyebrow-light"><span/> HOME VISITS IN AHMEDABAD</div><h2>Care, closer to home.</h2><p>Tell us your locality and the support you need. We’ll check availability and speak with you about the next step.</p></div>
        <button type="button" className="mu-button mu-button-paper" onClick={() => openBooking()}>Check your area <ArrowUpRight size={17}/></button>
      </section>

      <section className="mu-section mu-faq-section" id="faq">
        <div className="mu-faq-heading"><div className="mu-eyebrow"><span/> GOOD TO KNOW</div><h2>Questions before<br/><em>you get started.</em></h2><p>{faqDescription}</p><button type="button" className="mu-text-link" onClick={() => openBooking()}>Have another question? Contact MoveUp <ArrowRight size={16}/></button></div>
        <div className="mu-faq-list">
          {faqItems.map((item,index) => <article className={openFaq===index?'mu-faq-item open':'mu-faq-item'} key={item.q}>
            <button type="button" onClick={() => setOpenFaq(openFaq===index?-1:index)} aria-expanded={openFaq===index}><span>{item.q}</span><ChevronDown size={20}/></button>
            {openFaq===index && <p>{item.a}</p>}
          </article>)}
        </div>
      </section>

      <section className="mu-final-cta">
        <div className="mu-eyebrow mu-eyebrow-light"><span/> YOUR NEXT STEP STARTS HERE</div>
        <div className="mu-final-grid"><h2>Let’s get you<br/><em>moving forward.</em></h2><div><p>Tell us a little about what you need. Our team will get in touch to discuss whether a home visit is suitable and when it may be arranged.</p><button type="button" className="mu-button mu-button-paper mu-button-large" onClick={() => openBooking()}>Request a home visit <ArrowUpRight size={18}/></button></div></div>
        <div className="mu-final-orbit mu-orbit-one"/><div className="mu-final-orbit mu-orbit-two"/>
      </section>
    </main>

    <footer className="mu-footer">
      <div className="mu-footer-main">
        <div className="mu-footer-brand"><a href="#home"><img src={moveupLogo} alt="MoveUp Physiotherapy"/></a><p>Home-visit physiotherapy, centred on what matters to you.</p></div>
        <div className="mu-footer-col"><strong>Explore</strong><a href="#services">Services</a><a href="#conditions">Conditions</a><a href="#first-visit">Your first visit</a><a href="#faq">FAQs</a></div>
        <div className="mu-footer-col"><strong>MoveUp</strong><a href="#about">Our approach</a><a href="#privacy">Privacy policy</a><a href="#terms">Terms of use</a><a href="#admin" className="mu-admin-link">Admin sign in</a></div>
        <div className="mu-footer-contact"><strong>Ready to talk?</strong><p>Share your area and what you need help with. We’ll take it from there.</p><button type="button" className="mu-button mu-button-dark" onClick={() => openBooking()}>Request a visit <ArrowUpRight size={16}/></button></div>
      </div>
      <div className="mu-footer-bottom"><span>© {new Date().getFullYear()} MoveUp Physiotherapy</span><span>Ahmedabad, Gujarat, India</span><span>Photography is illustrative and does not depict MoveUp patients or clinicians.</span></div>
    </footer>

    {bookingOpen && <div className="mu-modal-overlay" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setBookingOpen(false) }}>
      <section className="mu-booking-modal" role="dialog" aria-modal="true" aria-labelledby="mu-booking-title">
        <button type="button" className="mu-modal-close" onClick={() => !busy && setBookingOpen(false)} aria-label="Close booking form"><X size={21}/></button>
        <div className="mu-eyebrow"><span/> MOVEUP HOME VISIT</div>
        <h2 id="mu-booking-title">Let’s talk about your care.</h2>
        <p className="mu-modal-intro">Share a few details and our team will contact you to discuss availability. This is an appointment request, not a confirmed booking.</p>
        <form onSubmit={submitBooking}>
          <div className="mu-form-grid">
            <label>Full name<input required name="name" value={form.name} onChange={changeForm} placeholder="Your full name" minLength={2} maxLength={100} autoComplete="name"/></label>
            <label>Phone number<input required name="phone" type="tel" value={form.phone} onChange={changeForm} placeholder="Mobile number" maxLength={20} autoComplete="tel"/></label>
            <label className="wide">Area / locality<input required name="area" value={form.area} onChange={changeForm} placeholder="e.g. Motera, Ahmedabad" minLength={2} maxLength={120} autoComplete="address-level2"/></label>
            <label className="wide">Service required<select required name="service" value={form.service} onChange={changeForm}><option value="">Choose a service</option>{services.map(item => <option key={item.id} value={item.title}>{item.title}</option>)}</select></label>
            <label className="wide">Preferred date <span className="mu-optional">(optional)</span><input type="date" name="preferredDate" value={form.preferredDate} onChange={changeForm} min={localDate()}/></label>
            <label className="wide">Brief note <span className="mu-optional">(optional)</span><textarea name="notes" value={form.notes} onChange={changeForm} maxLength={1000} rows={3} placeholder="Briefly describe the support you are looking for"/></label>
          </div>
          <label className="mu-consent"><input type="checkbox" name="whatsappConsent" checked={form.whatsappConsent} onChange={changeForm}/><span>I agree to be contacted on WhatsApp about this appointment request.</span></label>
          <button type="submit" className="mu-button mu-button-dark mu-submit" disabled={busy}>{busy?'Sending request…':'Submit appointment request'} <ArrowUpRight size={17}/></button>
          {message && <p className={messageType==='success'?'mu-form-message success':'mu-form-message error'} role="status" aria-live="polite">{messageType==='success'&&<CheckCircle2 size={17}/>} {message}</p>}
          <p className="mu-privacy-note"><ShieldCheck size={14}/> Your details are used to respond to this request. Please avoid entering sensitive medical information in this form.</p>
        </form>
      </section>
    </div>}
  </div>
}
