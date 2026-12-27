const normalizeSearchText = value => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('en-IN')
  .trim()

export const matchesSearch = (query, ...values) => {
  const tokens = normalizeSearchText(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  // A phone number is found however its spaces and country code were typed or saved.
  const digits = String(query).replace(/\D/g, '')
  if (digits.length > 4 && /^[\d\s+()-]+$/.test(query) && values.some(value => String(value ?? '').replace(/\D/g, '').includes(digits.slice(-10)))) return true
  const content = normalizeSearchText(values.filter(value => value !== null && value !== undefined).join(' '))
  return tokens.every(token => content.includes(token))
}
