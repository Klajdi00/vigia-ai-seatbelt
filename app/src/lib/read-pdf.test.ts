import { describe, expect, it } from 'vitest'
import { readPdfLines } from './read-pdf'

// The smallest real PDF: one page with the given drawing commands.
function pdf(draw: string) {
  return new Blob([
    `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj
4 0 obj<</Length ${draw.length}>>stream
${draw}
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`,
  ])
}

describe('readPdfLines', () => {
  it('puts words on the same height back on one line, left to right', async () => {
    const lines = await readPdfLines(
      pdf(
        'BT /F 12 Tf 400 700 Td (420.00) Tj ET BT /F 12 Tf 50 700 Td (Total due) Tj ET BT /F 12 Tf 50 740 Td (Harbour) Tj ET'
      )
    )
    expect(lines).toEqual(['Harbour', 'Total due 420.00'])
  })
  it('says so when there is no text or no PDF', async () => {
    await expect(readPdfLines(pdf('0 0 50 50 re f'))).rejects.toThrow(/picture/)
    await expect(readPdfLines(new Blob(['hello']))).rejects.toThrow(
      /can't be read as a PDF/
    )
  })
})
