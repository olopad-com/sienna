/**
 * JSON with a line for every value. Only the space between changes: numbers
 * and strings stay exactly as they are in the file. Null when it is not JSON.
 */
export function prettyJson(text: string): string | null {
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  const out: string[] = [];
  let depth = 0;
  const line = (): string => `\n${'  '.repeat(depth)}`;
  for (let i = 0; i < text.length; ) {
    const sign = text.charAt(i);
    if (sign === '"') {
      const end = endOfString(text, i);
      out.push(text.slice(i, end));
      i = end;
    } else if (sign === '{' || sign === '[') {
      const short = shortList(text, i);
      if (short) {
        out.push(short.includes('"') ? short : short.replace(/\s+/g, '').replaceAll(',', ', '));
        i += short.length;
        continue;
      }
      depth++;
      out.push(sign, line());
      i++;
    } else if (sign === '}' || sign === ']') {
      depth--;
      out.push(line(), sign);
      i++;
    } else if (sign === ',') {
      out.push(',', line());
      i++;
    } else if (sign === ':') {
      out.push(': ');
      i++;
    } else if (/\s/.test(sign)) i++;
    else {
      const plain = /[^\s{}[\],:"]*/y;
      plain.lastIndex = i;
      const value = plain.exec(text)?.[0] || sign;
      out.push(value);
      i += value.length;
    }
  }
  return out.join('');
}

/** One value per line, as `.jsonl` has it: each on its own. */
export const prettyLines = (text: string): string => text.split('\n').map((line) => (line.trim() ? (prettyJson(line) ?? line) : line)).join('\n');

function endOfString(text: string, start: number): number {
  for (let at = text.indexOf('"', start + 1); at >= 0; at = text.indexOf('"', at + 1)) {
    let slashes = 0;
    while (text.charAt(at - 1 - slashes) === '\\') slashes++;
    if (slashes % 2 === 0) return at + 1;
  }
  return text.length;
}

/** Nothing inside, or a few plain values: they stay on one line. */
function shortList(text: string, start: number): string | null {
  const list = /^(?:\{\s*\}|\[[^[\]{}\\]{0,72}\])/.exec(text.slice(start, start + 80))?.[0];
  return list && (list.split('"').length - 1) % 2 === 0 ? list : null;
}
