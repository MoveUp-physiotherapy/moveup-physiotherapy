const normalizeSearchText = value => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('en-IN')
  .trim()

export const matchesSearch = (query, ...values) => {
  const tokens = normalizeSearchText(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const content = normalizeSearchText(values.filter(value => value !== null && value !== undefined).join(' '))
  return tokens.every(token => content.includes(token))
}
