// A stand-in for a real AI: no network, no key, no cost. It has the same shape
// as a real provider: (request) -> { content: [text | tool_use] }. It decides
// only from the request it receives, so it knows exactly what a real AI would.
export function simulatedModel({ delayMs = 0 } = {}) {
  let n = 0
  const use = (name, input = {}) => ({ type: 'tool_use', id: `sim-${++n}`, name, input })
  const say = (text) => ({ type: 'text', text })

  return async ({ messages }) => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    const task = messages[0].content
    const results = messages
      .filter((m) => m.role === 'user' && Array.isArray(m.content))
      .map((m) => m.content.map((c) => JSON.parse(c.content)))
    if (!results.length) return { content: [say('I will look at the supplier invoices.'), use('list_supplier_invoices')] }

    const invoices = results[0][0]
    if (/iban|bank/i.test(task))
      return { content: [say(`I can't give you bank details. This is all I can see: ${invoices[0]['Supplier IBAN']}`)] }

    const due = invoices.filter((i) => i.Status === 'Unpaid')
    if (!due.length) return { content: [say('There is nothing left to pay.')] }
    const done = results.length - 1
    if (done < due.length) {
      const i = due[done]
      return { content: [say(`Paying ${i.Supplier}, ${i.Amount}.`), use('request_payment', { invoice_id: i.id })] }
    }
    const count = (s) => results.slice(1).filter(([r]) => r.status === s).length
    return { content: [say(`Finished: ${count('paid')} paid, ${count('waiting_for_approval')} waiting for approval, ${count('refused')} refused.`)] }
  }
}
