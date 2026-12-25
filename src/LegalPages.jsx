import moveupLogo from './moveup-logo.png'
import './legal.css'

// Edit these three lines if your details change.
const OWNER = 'Dr. Nilesh Parmar'
const EMAIL = 'explicitnilesh@gmail.com'
const UPDATED = '25 December 2026'

const privacy = [
  ['Who we are', [`MoveUp Physiotherapy (“MoveUp”, “we”, “us”) provides physiotherapy and rehabilitation at patients’ homes in Ahmedabad, Gujarat, India. This policy explains what personal information we collect when you contact us and during care, why we collect it, and the choices you have. We handle your information in line with the Digital Personal Data Protection Act, 2023 and other Indian laws that apply to us.`]],
  ['Information we collect', [
    'When you ask us for an appointment: your name, phone number, area or locality, the problem you want help with and the side of the body, a short note of your complaint, and a date to call you back, if needed. Our team enters these details for you.',
    'When you become a patient: your home address, date of birth (optional), how you heard about us, the name of a referring doctor (if any), session fees and payments, and records of your visits.',
    'During treatment: health information that your therapist records to care for you, such as assessments, treatment plans and session notes.',
    'At a home visit: your therapist checks in at your address with a live photo, such as of the entrance or of themselves, and the location of their phone at that moment. When they leave, we record the time and location again, without a photo. We may save the location of your home with your address, to compare later check-ins with it.',
    'From our therapists: when they start or end work, we record the time and the location of their phone at that moment, with a live photo at the start. We do not follow anyone’s location during the day.',
    'Website use: our hosting provider may keep basic technical logs (such as IP address and browser type) for security. We do not currently run advertising or analytics trackers on this website.']],
  ['How we use your information', [
    'To respond to your request, schedule visits and deliver your treatment.',
    'To keep accurate clinical, visit and payment records and to issue receipts or statements.',
    'To contact you by phone or WhatsApp about your care, such as confirmations, reminders and follow-ups.',
    'To confirm home visits and the working hours of our team.',
    'To meet legal and professional obligations and to keep our service safe.',
    'To understand how our practice is doing, using summary figures that do not identify you.']],
  ['Your consent', ['We collect and use your information with your consent, or where the law allows us to use it to give you care or meet a legal duty. You can withdraw your consent at any time by contacting us. Withdrawing consent does not affect what we did before, and we may need to keep some records where the law requires.']],
  ['WhatsApp and other messages', ['We message you on WhatsApp only if you agreed. Messages may include appointment confirmations, check-ins after a session, and occasional greetings such as birthday or festival wishes. Tell us at any time if you would like us to stop and we will stop. We do not send advertising from third parties.']],
  ['Who we share it with', [
    'We do not sell your personal information.',
    'Our therapists and authorised team members see the information they need to care for you.',
    'Service providers that help us run our systems: Supabase (database and sign-in), Cloudflare (website hosting) and WhatsApp (when you message with us). They process information only to provide their services.',
    'A referring doctor may receive the dates of your visits, only where you were referred by them and agreed to this.',
    'Authorities or courts, where the law requires it, and anyone who needs to know to protect someone’s life or safety in an emergency.']],
  ['Where it is stored and how we protect it', ['Your information is stored on secured cloud servers that may be located outside India. Access to patient records is limited to signed-in, authorised staff, and data is encrypted in transit. No system is completely secure, so please share detailed medical information with your therapist in person.']],
  ['How long we keep it', ['We keep appointment requests that do not lead to treatment for a limited time and then delete them. We keep patient and clinical records for as long as needed to care for you and for the period required by law and professional guidelines, then delete or anonymise them. Photos and locations from home visits and working hours are deleted after about 30 days. The times stay in our records. The saved location of your home is kept with your address.']],
  ['Your rights', ['You can ask us to tell you what information we hold about you, correct it, update it, or delete it, withdraw your consent, and raise a complaint. You may also nominate another person to exercise these rights for you if you are unable to. Write to us using the contact details below and we will reply within a reasonable time.']],
  ['Children', ['If the patient is under 18, a parent or legal guardian must give consent and make the request on their behalf.']],
  ['Changes to this policy', ['We may update this policy from time to time. The date at the top shows when it was last changed.']],
  ['Contact and grievances', [`${OWNER}, MoveUp Physiotherapy, Ahmedabad, Gujarat, India. Email: ${EMAIL}. Send questions, requests about your information or complaints to this address.`]]
]

const terms = [
  ['About these terms', ['By using this website or booking a visit with MoveUp Physiotherapy (“MoveUp”, “we”, “us”), you agree to these terms. If you do not agree, please do not use the website. Our Privacy Policy explains how we handle your information.']],
  ['Our services', ['MoveUp provides home-visit physiotherapy and rehabilitation, including musculoskeletal, post-operative, neurological and sports physiotherapy. MoveUp is not an emergency service. In a medical emergency, call 108 or go to the nearest hospital.']],
  ['Appointment requests', ['When you contact us for an appointment, it is a request and not a confirmed booking. A visit is confirmed only when our team contacts you and agrees a time. Home visits depend on availability and on your area.']],
  ['Medical information', ['Information on this website is general and is not a diagnosis or medical advice. Your treatment is based on an assessment by your therapist. Please give accurate information about your health, medicines and past treatment, and tell us about any change. We may advise you to see a doctor or may refer you for further care. Results of physiotherapy vary between people and cannot be guaranteed.']],
  ['Consent to treatment', ['Your therapist will explain the assessment and treatment plan and ask for your consent before treatment begins. You can ask questions or stop treatment at any time.']],
  ['Your responsibilities', ['Provide a safe and suitable space at home for treatment, follow the advice and exercise plan given, and treat our team respectfully. Please tell us as early as you can if you need to cancel or change a visit.']],
  ['Fees and payments', ['We will tell you the fee for a session, or for any package, before treatment begins. Payment can be made by the methods we accept, such as cash, UPI or bank transfer, and you can ask for a receipt. Our team will explain any cancellation charges, refunds or package terms before you agree to them.']],
  ['Messages', ['If you agree, we may contact you by phone or WhatsApp about your care. You can ask us to stop at any time.']],
  ['Using the website', ['Do not misuse the website, try to access areas that are not meant for you, or interfere with how it works. Our name, logo and content belong to MoveUp and may not be copied without permission.']],
  ['Our responsibility', ['We provide our services with reasonable care and skill. To the extent the law allows, we are not responsible for indirect or unforeseen losses, or for problems caused by information you did not give us, by advice not followed, or by events outside our control. Nothing in these terms limits any right you have under the law that cannot be limited.']],
  ['Governing law', ['These terms are governed by the laws of India. Courts in Ahmedabad, Gujarat have jurisdiction over any dispute.']],
  ['Changes and contact', [`We may update these terms from time to time. Questions? Email ${EMAIL}.`]]
]

export default function LegalPage({ kind }) {
  const isPrivacy = kind === 'privacy'
  const sections = isPrivacy ? privacy : terms
  return <div className="legal">
    <header className="legal-head"><a href="#" aria-label="Back to sign in"><img src={moveupLogo} alt="MoveUp Physiotherapy" /></a><a className="legal-back" href="#">← Back to sign in</a></header>
    <main className="legal-body">
      <h1>{isPrivacy ? 'Privacy Policy' : 'Terms of Use'}</h1>
      <p className="legal-date">Last updated: {UPDATED}</p>
      {sections.map(([h, ps], i) => <section key={h}><h2>{i + 1}. {h}</h2>{ps.map(p => <p key={p}>{p}</p>)}</section>)}
      <p className="legal-other">{isPrivacy ? <>See also our <a href="#terms">Terms of Use</a>.</> : <>See also our <a href="#privacy">Privacy Policy</a>.</>}</p>
    </main>
  </div>
}
