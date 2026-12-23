// Reads the text of a PDF inside the browser. The file is never uploaded: only
// the fields a person has checked are sent to the server.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

const MAX_BYTES = 10 * 1024 * 1024
const MAX_PAGES = 5

export class PdfProblem extends Error {}

export async function readPdfLines(file: Blob): Promise<string[]> {
  if (file.size > MAX_BYTES) throw new PdfProblem('This file is over 10 MB.')
  const data = new Uint8Array(await file.arrayBuffer())
  // Loaded only when someone picks a file: the library is large.
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const task = pdfjs.getDocument({ data, enableXfa: false })
  try {
    const pdf = await task.promise
    const lines: string[] = []
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent()
      const words = items
        .filter((i) => 'str' in i)
        .filter((i) => i.str.trim())
        .map((i) => ({
          text: i.str,
          x: i.transform[4],
          y: i.transform[5],
          end: i.transform[4] + i.width,
          size: i.height || 10,
        }))
        .sort((a, b) => b.y - a.y || a.x - b.x)
      const rows: (typeof words)[] = []
      for (const w of words) {
        const row = rows[rows.length - 1]
        if (row && Math.abs(row[0].y - w.y) < w.size / 2) row.push(w)
        else rows.push([w])
      }
      for (const row of rows) {
        row.sort((a, b) => a.x - b.x)
        lines.push(
          row.reduce((s, w, i) => {
            const gap = i ? w.x - row[i - 1].end : 0
            return s + (i && gap > w.size * 0.15 ? ' ' : '') + w.text
          }, '')
        )
      }
    }
    if (!lines.length)
      throw new PdfProblem(
        "This PDF is a picture, for example a scan. VIGIA can't read scans yet, so fill in the fields yourself."
      )
    return lines
  } catch (e) {
    if (e instanceof PdfProblem) throw e
    const name = (e as Error)?.name
    throw new PdfProblem(
      name === 'PasswordException'
        ? 'This PDF is locked with a password.'
        : name === 'InvalidPDFException'
          ? "This file can't be read as a PDF."
          : 'The PDF reader did not work. Fill in the fields yourself.'
    )
  } finally {
    void task.destroy()
  }
}
