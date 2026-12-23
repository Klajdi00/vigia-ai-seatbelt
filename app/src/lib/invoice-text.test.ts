import { describe, expect, it } from 'vitest'
import { isIban, readInvoiceText } from './invoice-text'

describe('isIban', () => {
  it('accepts real check digits and refuses one wrong character', () => {
    expect(isIban('FR14 2004 1010 0505 0001 3M02 606')).toBe(true)
    expect(isIban('fr1420041010050500013m02606')).toBe(true)
    expect(isIban('FR14 2004 1010 0505 0001 3M02 607')).toBe(false)
    expect(isIban('DE89')).toBe(false)
  })
})

describe('readInvoiceText', () => {
  it('reads an English invoice', () => {
    expect(
      readInvoiceText([
        'Harbour Print Ltd',
        'INVOICE',
        'Invoice number: HP-3310 Date: 15/12/2026',
        'Due date: 14 January 2027',
        'Subtotal €350.00',
        'VAT €70.00',
        'Total due €420.00',
        'IBAN: DE89 3704 0044 0532 0130 00 BIC: COBADEFF',
      ])
    ).toEqual({
      Supplier: 'Harbour Print Ltd',
      Number: 'HP-3310',
      'Due Date': '2027-01-14',
      Amount: '€420',
      'Supplier IBAN': 'DE89 3704 0044 0532 0130 00',
    })
  })
  it('reads a French invoice, with the value under its label', () => {
    expect(
      readInvoiceText([
        'Menuiserie Laval',
        'Facture n° F2026-118',
        "Date d'échéance",
        '1er février 2027',
        'Total HT 1 028,75 €',
        'Total TTC 1 234,50 €',
        'IBAN FR14 2004 1010 0505 0001 3M02 606',
      ])
    ).toEqual({
      Supplier: 'Menuiserie Laval',
      Number: 'F2026-118',
      'Due Date': '2027-02-01',
      Amount: '€1,234.50',
      'Supplier IBAN': 'FR14 2004 1010 0505 0001 3M02 606',
    })
  })
  it('leaves a field empty instead of guessing', () => {
    const d = readInvoiceText([
      'Two Accounts Ltd',
      'Total due $420.00',
      'Due date: 31/02/2027',
      'IBAN DE89 3704 0044 0532 0130 00',
      'New IBAN: NL91 ABNA 0417 1643 00',
    ])
    expect(d).toEqual({ Supplier: 'Two Accounts Ltd' })
    expect(readInvoiceText(['IBAN DE89 3704 0044 0532 0130 01'])).toEqual({})
    expect(readInvoiceText([])).toEqual({})
  })
  it('never joins a date and an amount', () => {
    expect(
      readInvoiceText(['Net à payer au 15 01 2027 600,00 €']).Amount
    ).toBeUndefined()
  })
  it('prefers what is left to pay over the total', () => {
    expect(
      readInvoiceText([
        'Total TTC 900,00 €',
        'Acompte 300,00 €',
        'Net à payer 600,00 €',
      ]).Amount
    ).toBe('€600')
  })
})

describe('money owed to us', () => {
  it.each([
    ['Total due: -€500.00'],
    ['Net à payer : -500,00 €'],
    ['Total due (€500.00)'],
    ['Credit note', 'Total due €500.00'],
    ["Facture d'avoir", 'Net à payer 500,00 €'],
  ])('leaves the amount empty: %s', (...lines) => {
    expect(readInvoiceText(['Harbour Print Ltd', ...lines]).Amount).toBe(
      undefined
    )
  })
  it('reads a very long line quickly', () => {
    const began = performance.now()
    readInvoiceText([`Total ${'1 '.repeat(200_000)}`])
    expect(performance.now() - began).toBeLessThan(500)
  })
})
