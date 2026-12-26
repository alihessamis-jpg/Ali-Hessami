// "Add figure images" → all at once: picks the image files out of a .zip (or a
// multi-select) and pairs each with the figure whose note reference has the
// same file name. Files are passed on byte-for-byte, never re-compressed.
import JSZip from 'jszip'

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

function basename(path: string): string {
  return path.split('/').pop() ?? path
}

function mimeFor(name: string): string | null {
  return MIME_BY_EXT[name.split('.').pop()?.toLowerCase() ?? ''] ?? null
}

export async function collectFigureFiles(picked: File[]): Promise<File[]> {
  const out: File[] = []
  for (const file of picked) {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      if (mimeFor(file.name)) out.push(file)
      continue
    }
    const zip = await JSZip.loadAsync(await file.arrayBuffer())
    for (const entry of Object.values(zip.files)) {
      const name = basename(entry.name)
      const type = mimeFor(name)
      if (entry.dir || !type || entry.name.startsWith('__MACOSX/')) continue
      out.push(new File([await entry.async('arraybuffer')], name, { type }))
    }
  }
  return out
}

/** Pairs figures with files by file name (case-insensitive); figures with no matching file are left out. */
export function matchFigureFiles<F extends { id: string; file: string }>(figures: F[], files: File[]): Array<{ figure: F; file: File }> {
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]))
  return figures.flatMap((figure) => {
    const file = byName.get(basename(figure.file).toLowerCase())
    return file ? [{ figure, file }] : []
  })
}
