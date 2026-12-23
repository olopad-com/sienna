/** Lays pictures out in rows that fill the width, each as large as its neighbours and none of them cropped. */

export interface Line {
  /** The pictures in it: from this one up to, but not with, that one. */
  from: number;
  to: number;
  height: number;
  widths: number[];
}

/** How far a row may differ from the height that was asked for. */
const TALLEST = 1.8;
/** A last row that is almost full is filled like the others. */
const NEARLY = 1.12;

/**
 * `ratios` are widths divided by heights. Rows come out near `height`; together
 * with the gaps, each is exactly `width` wide, but for the last, which is not stretched.
 */
export function justify(ratios: number[], width: number, height: number, gap: number): Line[] {
  const lines: Line[] = [];
  if (width <= 0) return lines;
  let from = 0;
  let sum = 0;
  const fitting = (count: number, total: number): number => (width - gap * (count - 1)) / total;
  const close = (to: number, tall: number, full: boolean): void => {
    lines.push(place(ratios.slice(from, to), from, tall, full ? width : null, gap));
    from = to;
  };
  for (const [i, ratio] of ratios.entries()) {
    const count = i - from + 1;
    const tall = fitting(count, sum + ratio);
    sum += ratio;
    if (tall > height) continue;
    const without = count > 1 ? fitting(count - 1, sum - ratio) : Infinity;
    // With this picture the row gets lower than asked for, without it higher. The nearer one wins.
    if (without <= height * TALLEST && without / height < height / tall) {
      close(i, without, true);
      sum = ratio;
      const alone = fitting(1, ratio);
      if (alone > height) continue;
      close(i + 1, alone, true);
    } else close(i + 1, tall, true);
    sum = 0;
  }
  if (from < ratios.length) {
    const tall = fitting(ratios.length - from, sum);
    close(ratios.length, Math.min(tall, height * (tall <= height * NEARLY ? NEARLY : 1)), tall <= height * NEARLY);
  }
  return lines;
}

/** Whole pixels, so that edges are sharp and the row ends exactly where the others do. */
function place(ratios: number[], from: number, tall: number, width: number | null, gap: number): Line {
  const height = Math.max(1, Math.round(tall));
  const widths: number[] = [];
  const room = width === null ? null : width - gap * (ratios.length - 1);
  const total = ratios.reduce((sum, one) => sum + one, 0);
  let sum = 0;
  let used = 0;
  for (const ratio of ratios) {
    sum += ratio;
    const end = Math.round(room === null ? sum * tall : (sum / total) * room);
    widths.push(Math.max(1, end - used));
    used = end;
  }
  return { from, to: from + ratios.length, height, widths };
}

/** Which rows lie between two heights, when `tops` says where each begins and, last, where all of them end. */
export function between(tops: number[], from: number, to: number): [first: number, end: number] {
  const last = tops.length - 1;
  const rowAt = (y: number): number => {
    let [low, high] = [0, last];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((tops[middle + 1] ?? Infinity) <= y) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const first = Math.min(rowAt(from), last);
  return [first, Math.min(last, Math.max(first, rowAt(to)) + 1)];
}
