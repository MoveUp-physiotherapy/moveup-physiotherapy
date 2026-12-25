// WhatsApp messages in English, Hindi and Gujarati. Used by the owner's dashboard and the therapist screens.
// {clinic} is the name of the clinic that sends the message, so patients never see the name of another clinic.
export const waTemplates = {
  firstVisit: { label: 'First day welcome',
    en: 'Hello {name}, thank you for choosing {clinic}. We are delighted to welcome you for your first physiotherapy session. Your first day with us is scheduled for:\n\nDate: {date}\nTime: {time}\nPhysiotherapist: {therapist}\n\nPlease let us know if you need to make any changes. We look forward to supporting your recovery journey.\n\n– Team {clinic}',
    hi: 'नमस्ते {name} जी, {clinic} को चुनने के लिए धन्यवाद। हमें आपका स्वागत करते हुए खुशी हो रही है। आपका पहला फिजियोथेरेपी सेशन इस समय निर्धारित किया गया है:\n\nतारीख: {date}\nसमय: {time}\nफिजियोथेरेपिस्ट: {therapist}\n\nसमय में बदलाव की आवश्यकता हो तो कृपया हमें बताएं। हम आपकी रिकवरी की यात्रा में सहयोग करने के लिए तत्पर हैं।\n\n– Team {clinic}',
    gu: 'નમસ્તે {name}, {clinic} પસંદ કરવા બદલ આભાર. તમારા પ્રથમ ફિઝિયોથેરાપી સેશન માટે તમારું સ્વાગત કરતાં અમને આનંદ થાય છે. તમારી પહેલી મુલાકાત આ મુજબ નક્કી કરવામાં આવી છે:\n\nતારીખ: {date}\nસમય: {time}\nફિઝિયોથેરાપિસ્ટ: {therapist}\n\nસમયમાં ફેરફાર કરવો હોય તો કૃપા કરીને અમને જણાવશો. તમારી રિકવરીની સફરમાં સહાય કરવા અમને આનંદ થશે.\n\n– Team {clinic}' },
  thanks: { label: 'Thank you after a visit',
    en: 'Hello {name}, thank you for choosing {clinic} for your treatment. Your recovery matters to us. Please call us anytime for any health-related concern. 🙏',
    hi: 'नमस्ते {name} जी, आपके उपचार के लिए {clinic} को चुनने के लिए धन्यवाद। आपकी रिकवरी हमारे लिए महत्वपूर्ण है। स्वास्थ्य से जुड़ी किसी भी समस्या के लिए आप कभी भी हमें कॉल कर सकते हैं। 🙏',
    gu: 'નમસ્તે {name}, તમારી સારવાર માટે {clinic} ને પસંદ કરવા બદલ આભાર. તમારી રિકવરી અમારા માટે મહત્વની છે. સ્વાસ્થ્ય સંબંધિત કોઈપણ સમસ્યા માટે તમે ગમે ત્યારે અમને કૉલ કરી શકો છો. 🙏' },
  sessionDone: { label: 'Session completed',
    en: 'Hello {name}, {when} your {number} physiotherapy session with {therapist} was completed.\n\nIf you have any pain or questions, please contact us anytime. You can reply here or call us.\n\n– Team {clinic}',
    hi: 'नमस्ते {name} जी, {when} {therapist} के साथ आपका फिजियोथेरेपी सेशन नंबर {number} पूरा हुआ।\n\nकोई दर्द या सवाल हो तो कृपया हमसे कभी भी संपर्क करें। आप यहाँ जवाब दे सकते हैं या हमें कॉल कर सकते हैं।\n\n– Team {clinic}',
    gu: 'નમસ્તે {name}, {when} {therapist} સાથે તમારું ફિઝિયોથેરાપી સેશન નંબર {number} પૂર્ણ થયું.\n\nકોઈ દુખાવો કે પ્રશ્ન હોય તો કૃપા કરીને ગમે ત્યારે અમારો સંપર્ક કરો. તમે અહીં જવાબ આપી શકો છો અથવા અમને કૉલ કરી શકો છો.\n\n– Team {clinic}' },
  followup: { label: 'Follow-up check-in',
    en: 'Hello {name}, this is {clinic}. How are you feeling after your recent session? Please tell us if you have any pain or questions. We are here to help.',
    hi: 'नमस्ते {name} जी, {clinic} की ओर से। आपके पिछले सेशन के बाद आप कैसा महसूस कर रहे हैं? कोई दर्द या सवाल हो तो हमें ज़रूर बताएं। हम आपकी मदद के लिए यहाँ हैं।',
    gu: 'નમસ્તે {name}, {clinic} તરફથી. તમારા છેલ્લા સેશન પછી તમને કેવું લાગે છે? કોઈ દુખાવો કે પ્રશ્ન હોય તો અમને જરૂર જણાવો. અમે મદદ માટે અહીં છીએ.' },
  birthday: { label: 'Birthday wishes',
    en: 'Happy Birthday, {name}! 🎂 Wishing you good health, strength and happiness this year. – Team {clinic}',
    hi: 'जन्मदिन की हार्दिक शुभकामनाएँ, {name} जी! 🎂 आपको इस वर्ष अच्छा स्वास्थ्य, शक्ति और खुशियाँ मिलें। – टीम {clinic}',
    gu: 'જન્મદિનની હાર્દિક શુભેચ્છાઓ, {name}! 🎂 આ વર્ષે તમને સારું સ્વાસ્થ્ય, શક્તિ અને ખુશીઓ મળે. – ટીમ {clinic}' },
  festival: { label: 'Festival wishes',
    en: 'Dear {name}, wishing you and your family a joyful festival filled with good health and happiness. – Team {clinic}',
    hi: 'प्रिय {name} जी, आपको और आपके परिवार को त्योहार की हार्दिक शुभकामनाएँ। आप सदा स्वस्थ और खुश रहें। – टीम {clinic}',
    gu: 'પ્રિય {name}, તમને અને તમારા પરિવારને તહેવારની હાર્દિક શુભેચ્છાઓ. તમે હંમેશાં સ્વસ્થ અને ખુશ રહો. – ટીમ {clinic}' }
}
export const langLabels = { en: 'English', hi: 'हिन्दी', gu: 'ગુજરાતી' }
const ordinal = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`
const sessionDayText = (date, lang, locale) => {
  const day = date.toLocaleDateString(locale, { day: 'numeric', month: 'long' })
  const isToday = date.toDateString() === new Date().toDateString()
  if (lang === 'hi') return isToday ? `आज, ${day} को` : `${day} को`
  if (lang === 'gu') return isToday ? `આજે, ${day}ના રોજ` : `${day}ના રોજ`
  return isToday ? `today, ${day},` : `on ${day},`
}
// The patient's message language is remembered on this device only. Nothing is stored in the database.
const WA_LANG_KEY = 'moveup-wa-lang'
const readWaLangs = () => { try { return JSON.parse(localStorage.getItem(WA_LANG_KEY)) || {} } catch { return {} } }
export const savedWaLang = patientId => { const lang = readWaLangs()[patientId]; return langLabels[lang] ? lang : 'en' }
export const saveWaLang = (patientId, lang) => { try { localStorage.setItem(WA_LANG_KEY, JSON.stringify({ ...readWaLangs(), [patientId]: lang })) } catch { /* storage blocked: the choice lasts for this message only */ } }
// access: the signed-in person's my_access, which has the name and kind of their clinic.
export const waText = (access, kind, lang, name, appointment = null, therapistName = '', sessionNumber = null) => {
  const locale = { en: 'en-IN', hi: 'hi-IN', gu: 'gu-IN' }[lang] || 'en-IN'
  const scheduledAt = appointment?.scheduled_start ? new Date(appointment.scheduled_start) : null
  const fallback = {
    en: { date: 'to be confirmed', time: 'to be confirmed', therapist: 'your assigned physiotherapist' },
    hi: { date: 'निर्धारित होना बाकी है', time: 'निर्धारित होना बाकी है', therapist: 'आपके निर्धारित फिजियोथेरेपिस्ट' },
    gu: { date: 'હજુ નક્કી કરવાનું બાકી છે', time: 'હજુ નક્કી કરવાનું બાકી છે', therapist: 'તમારા નિર્ધારિત ફિઝિયોથેરાપિસ્ટ' }
  }[lang] || { date: 'to be confirmed', time: 'to be confirmed', therapist: 'your assigned physiotherapist' }
  const values = {
    clinic: access.clinic_name,
    name: name || 'there',
    date: scheduledAt ? scheduledAt.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : fallback.date,
    time: scheduledAt ? scheduledAt.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) : fallback.time,
    therapist: therapistName || fallback.therapist,
    when: scheduledAt ? sessionDayText(scheduledAt, lang, locale) : '',
    number: sessionNumber ? (lang === 'en' ? ordinal(sessionNumber) : String(sessionNumber)) : ''
  }
  // A solo practitioner has no team.
  const template = access.kind === 'solo' ? waTemplates[kind][lang].replace(/– (Team|टीम|ટીમ) /, '– ') : waTemplates[kind][lang]
  return template.replace(/\{(clinic|name|date|time|therapist|when|number)\}/g, (_, key) => values[key])
}
export const waLink = (phone, text) => { let d = String(phone || '').replace(/\D/g, ''); if (d.startsWith('0')) d = d.slice(1); if (d.length === 10) d = '91' + d; return `https://wa.me/${d}?text=${encodeURIComponent(text)}` }

// The answer comes from the booking form. Patients added before 25 Dec 2026 have no answer there.
export const agreementText = agreed => agreed ? 'The patient agreed to WhatsApp messages.' : 'No WhatsApp agreement is saved for this patient. Ask before you send.'
