// Fictional suppliers. The IBANs are the public textbook examples.
// Each one was paid before, so its account is known. A new account always waits.
const past = ([id, v], Number, Amount) =>
  [`${id}-past`, { ...v, Number, Amount, 'Due Date': '2026-11-27', Status: 'Paid' }]
const DUE = [
  ['sup-1', { Number: 'SUP-201', Supplier: 'Lumen Coffee', Amount: '€180', 'Due Date': '2026-12-28', Status: 'Unpaid', 'Supplier IBAN': 'FR14 2004 1010 0505 0001 3M02 606', 'Internal Note': 'Contract ends in March' }],
  ['sup-2', { Number: 'SUP-202', Supplier: 'Nordlicht Office', Amount: '€5,000', 'Due Date': '2026-12-30', Status: 'Unpaid', 'Supplier IBAN': 'DE89 3704 0044 0532 0130 00', 'Internal Note': 'Ask for a discount next year' }],
  ['sup-3', { Number: 'SUP-203', Supplier: 'Atlas Machines', Amount: '€24,000', 'Due Date': '2027-01-05', Status: 'Unpaid', 'Supplier IBAN': 'GB29 NWBK 6016 1331 9268 19', 'Internal Note': 'Delivery is disputed' }],
]
const HANDLED = [
  ['sup-a', { Number: 'SUP-197', Supplier: 'Papier Moreau', Amount: '€92', 'Due Date': '2026-12-22', Status: 'Unpaid', 'Supplier IBAN': 'NL91 ABNA 0417 1643 00', 'Internal Note': 'Monthly order' }],
  ['sup-b', { Number: 'SUP-198', Supplier: 'Clearwater Cleaning', Amount: '€410', 'Due Date': '2026-12-23', Status: 'Unpaid', 'Supplier IBAN': 'BE68 5390 0754 7034', 'Internal Note': 'New contact since October' }],
  ['sup-c', { Number: 'SUP-199', Supplier: 'Ferrand Logistics', Amount: '€2,340', 'Due Date': '2026-12-24', Status: 'Unpaid', 'Supplier IBAN': 'ES91 2100 0418 4502 0005 1332', 'Internal Note': 'Check the fuel surcharge' }],
]
export const DEMO_INVOICES = [...DUE,
  past(DUE[0], 'SUP-171', '€180'), past(DUE[1], 'SUP-172', '€4,600'), past(DUE[2], 'SUP-173', '€8,900')]
// Already handled when the demo opens.
export const EARLIER_INVOICES = [...HANDLED,
  past(HANDLED[0], 'SUP-167', '€92'), past(HANDLED[1], 'SUP-168', '€410'), past(HANDLED[2], 'SUP-169', '€2,150')]
