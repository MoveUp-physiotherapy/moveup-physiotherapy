// The database sends at most 1,000 rows for one request, without any warning. Totals need every row, so this asks page by page.
// `build` returns a new query each time. The query must have an order that never changes between two pages.
const PAGE = 1000
export async function fetchAll(build) {
  const rows = []
  for (;;) {
    const { data, error } = await build().range(rows.length, rows.length + PAGE - 1)
    if (error) return { data: null, error }
    rows.push(...data)
    if (data.length < PAGE) return { data: rows, error: null }
  }
}
