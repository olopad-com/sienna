/** Tables in text files, read a row at a time so that long ones open at once. */
const SEPARATORS = [',', ';', '\t', '|'];

export function separatorOf(text: string, file: string): string {
  if (/\.tsv$/i.test(file)) return '\t';
  const lines = text.slice(0, 20_000).split('\n', 20).filter(Boolean);
  const score = (one: string): number => {
    const counts = lines.map((line) => cellsOf(line, one).length);
    const first = counts[0] ?? 0;
    return first < 2 ? 0 : counts.filter((count) => count === first).length * 100 + first;
  };
  return SEPARATORS.reduce((best, one) => (score(one) > score(best) ? one : best), ',');
}

/** Where each row begins. A break inside quotes does not end a row; a quote inside a cell, or one that is never closed, is just a character. */
export function rowsOf(text: string, separator = ',', quotes = true, whole = true): number[] {
  const rows: number[] = [];
  /** The row with a quote that is never closed, and all after it, line by line. Those before it stay as they are. */
  const plainFrom = (row: number): number[] => {
    const from = rows[row] ?? 0;
    return [...rows.slice(0, row), ...rowsOf(text.slice(from), separator, false).map((at) => at + from)];
  };
  let open = false;
  let began = 0;
  let spans = 0;
  let quote = quotes ? text.indexOf('"') : -1;
  for (let at = 0; at < text.length; ) {
    const end = text.indexOf('\n', at);
    const next = end < 0 ? text.length : end + 1;
    if (!open && next - at > 1) rows.push(at);
    while (quote >= 0 && quote < next) {
      let after = quote + 1;
      if (!open) [open, began] = [quote === at || text.charAt(quote - 1) === separator, rows.length - 1];
      else if (text.charAt(after) === '"') after++;
      else open = false;
      quote = text.indexOf('"', after);
    }
    spans = open ? spans + 1 : 0;
    if (spans > 500) return plainFrom(began);
    at = next;
  }
  // Where only a part is loaded, the rest of an open cell is still to come.
  return open && whole ? plainFrom(began) : rows;
}

export function cellsOf(row: string, separator: string): string[] {
  const line = row.replace(/\r?\n$/, '');
  if (!line.includes('"')) return line.split(separator);
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const sign = line.charAt(i);
    if (quoted) {
      if (sign !== '"') cell += sign;
      else if (line.charAt(i + 1) === '"') cell += line.charAt(i++);
      else quoted = false;
    } else if (sign === '"' && cell === '') quoted = true;
    else if (sign === separator) {
      cells.push(cell);
      cell = '';
    } else cell += sign;
  }
  return [...cells, cell];
}

export const isNumber = (cell: string): boolean => /^\s*[-+]?(?:\d[\d\s,.']*|\.\d+)(?:e[-+]?\d+)?\s*%?\s*$/i.test(cell);
