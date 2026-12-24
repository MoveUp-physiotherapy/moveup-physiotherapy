// One rule for every phone number box: the website, the owner's forms, reception, the team list and the worker.
export const PHONE_ERROR = 'Enter a 10-digit phone number. For a number outside India, start with + and the country code.'

// Used while typing. Drops letters, and turns Hindi and Gujarati digits into 0-9.
export const typePhone = value => value
  .replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966))
  .replace(/[૦-૯]/g, d => String(d.charCodeAt(0) - 0xae6))
  .replace(/[^0-9+() -]/g, '')

export function isPhone(value) {
  const text = String(value || '').trim()
  if (text.length > 20 || !/^[() -]*\+?[0-9() -]+$/.test(text)) return false
  const digits = text.replace(/\D/g, '')
  if (text.includes('+') && !digits.startsWith('91')) return /^[1-9]\d{7,14}$/.test(digits)
  return /^(91|0)?[1-9]\d{9}$/.test(digits) && !(text.includes('+') && digits.length !== 12)
}

// An older record keeps the number it was saved with, so the rest of it can still be edited.
export const phoneProblem = (value, saved) => (saved && value === saved) || isPhone(value) ? '' : PHONE_ERROR
