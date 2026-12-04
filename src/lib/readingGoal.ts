// Reader page goal: translated chapter notes carry no book page numbers, so
// pages are mapped onto sections evenly (the same rule the reading log uses
// when it credits pages for sections read).

/**
 * Index of the last section to read today so that `pagesLeft` more pages are
 * covered, starting after `furthestRead` (-1 = nothing read yet). Returns
 * `furthestRead` when nothing is left to read today.
 */
export function stopSectionIndex(sectionCount: number, totalPages: number, furthestRead: number, pagesLeft: number): number {
  if (sectionCount <= 0 || totalPages <= 0) return -1
  if (pagesLeft <= 0) return furthestRead
  const pagesPerSection = totalPages / sectionCount
  const more = Math.max(1, Math.ceil(pagesLeft / pagesPerSection - 1e-9))
  return Math.min(sectionCount - 1, furthestRead + more)
}

/** Approximate book page at the start of section `index`. */
export function estimatedPage(startPage: number, totalPages: number, sectionCount: number, index: number): number {
  if (sectionCount <= 0) return startPage
  return startPage + Math.floor((index / sectionCount) * totalPages)
}
