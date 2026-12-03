/** Choose where a captured report moves to the next page.

A break falls in the gap before a row, never through one. A heading that would
sit alone at the bottom of a page moves onto the next page with the rows under it.
*/

export type KeepBox = { top: number; bottom: number; head?: boolean };

export type PageSlice = { start: number; end: number; repeatHeader: boolean };

const MIN_ADVANCE = 12;

export function planPageSlices(options: {
  total: number;
  pageHeight: number;
  blocks: KeepBox[];
  header?: { top: number; bottom: number } | null;
  pad?: number;
}): PageSlice[] {
  const total = Math.max(0, options.total);
  const pageHeight = Math.max(1, options.pageHeight);
  const pad = Math.max(0, options.pad ?? 0);
  const header = options.header && options.header.bottom > options.header.top ? options.header : null;
  const blocks = options.blocks
    .filter((block) => block.bottom - block.top > 1 && block.bottom > 0 && block.top < total)
    .map((block) => ({
      top: Math.max(0, block.top),
      bottom: Math.min(total, block.bottom),
      head: Boolean(block.head),
    }))
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);

  if (total <= 1) return [{ start: 0, end: total, repeatHeader: false }];

  const usableAt = (start: number) => {
    const repeat = Boolean(header && start >= header.bottom - 1);
    const headerH = repeat && header ? header.bottom - header.top : 0;
    return Math.max(MIN_ADVANCE * 2, pageHeight - pad * 2 - headerH);
  };

  const slices: PageSlice[] = [];
  let y = 0;
  for (let guard = 0; guard < 300 && y < total - 1; guard += 1) {
    const usable = usableAt(y);
    if (y + usable >= total - 1) {
      slices.push({ start: y, end: total, repeatHeader: Boolean(header && y >= header.bottom - 1) });
      break;
    }

    let cut = y + usable;
    const crossing = blocks.filter((block) => block.top < cut - 0.5 && block.bottom > cut + 0.5);
    const tops = crossing.map((block) => block.top).filter((top) => top > y + MIN_ADVANCE);
    if (tops.length > 0) cut = Math.min(...tops);

    const onPage = blocks.filter((block) => block.top >= y - 0.5 && block.bottom <= cut + 0.5);
    const last = onPage.reduce<KeepBox | null>((winner, block) => {
      if (!winner || block.bottom > winner.bottom) return block;
      return winner;
    }, null);
    if (last?.head && last.top > y + MIN_ADVANCE) {
      const pulled = last.top;
      const crosses = blocks.some(
        (block) => block !== last && block.top < pulled - 0.5 && block.bottom > pulled + 0.5
      );
      if (!crosses) cut = pulled;
    }

    const hasInk = blocks.some((block) => block.bottom > y + 1 && block.top < cut - 1);
    if (!hasInk) {
      const next = blocks.find((block) => block.top >= y + 1);
      if (next && next.top < total - 1 && next.top > y) {
        y = next.top;
        continue;
      }
    }

    if (cut <= y + 1) cut = Math.min(total, y + usable);
    slices.push({ start: y, end: cut, repeatHeader: Boolean(header && y >= header.bottom - 1) });
    if (cut <= y) break;
    y = cut;
  }

  if (slices.length === 0) slices.push({ start: 0, end: total, repeatHeader: false });
  const covered = slices[slices.length - 1]?.end ?? 0;
  if (covered < total - 1) {
    slices.push({
      start: covered,
      end: total,
      repeatHeader: Boolean(header && covered >= header.bottom - 1),
    });
  }
  return slices;
}
