/** Finding words in the text that is loaded. */

/** More than this is not something to step through. */
export const MOST_FOUND = 20_000;

export const patternOf = (query: string): RegExp | null => (query.trim() ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu') : null);

/** Where the pattern begins, from `from` on. Every match is as long as what was asked for. */
export function findIn(text: string, pattern: RegExp, from = 0, most = MOST_FOUND): number[] {
  const found: number[] = [];
  pattern.lastIndex = from;
  for (let match = pattern.exec(text); match && found.length < most; match = pattern.exec(text)) found.push(match.index);
  return found;
}

/** Index of the first of the sorted places at or after `at`; their number when there is none. */
export function firstFrom(places: number[], at: number): number {
  let [low, high] = [0, places.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((places[middle] ?? 0) < at) low = middle + 1;
    else high = middle;
  }
  return low;
}
