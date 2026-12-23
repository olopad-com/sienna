/**
 * What a program printed for a terminal, as text. Colour codes become marks,
 * and a line that was written over again and again, as progress bars are,
 * shows what it says last.
 */
export interface Mark {
  from: number;
  to: number;
  /** Space-separated: a colour, `bold`, `dim`, `italic`, `underline`. */
  look: string;
}

export interface Printed {
  /** Characters at the end of what was shown before that this replaces. */
  drop: number;
  text: string;
  marks: Mark[];
}

const COLOURS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
/** Colours with their parameters; then window titles and links, which say nothing here; then every other command. */
const CODES = /\u001b\[([\d;:]*)m|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[()][A-Z0-9]|\u001b[=>78DEHM]/g;
/** A code whose end has not arrived yet. */
const HALF = /\u001b(?:\[[0-?]*[ -/]*|\][^\u0007\u001b]*)?$/;
const LONGEST_LINE = 1 << 16;

type Look = { colour: string } & Record<'bold' | 'dim' | 'italic' | 'underline', boolean>;
const PLAIN: Look = { colour: '', bold: false, dim: false, italic: false, underline: false };

export class Terminal {
  /** The line that is not finished, as it came, and how it looked where it began. */
  #open = '';
  #shown = 0;
  #look: Look = PLAIN;

  read(chunk: string): Printed {
    const drop = this.#shown;
    const raw = this.#open + chunk;
    // A file with nothing but carriage returns uses them to end its lines.
    const lines = (raw.includes('\n') ? raw.replaceAll('\r\n', '\n') : raw).split('\n');
    const marks: Mark[] = [];
    let text = '';
    let look = this.#look;
    for (const [i, line] of lines.entries()) {
      const last = i === lines.length - 1;
      if (last) [this.#open, this.#look, this.#shown] = [line, look, -text.length];
      look = this.#print(line, look, last, (piece, how) => {
        const name = nameOf(how);
        if (name) marks.push({ from: text.length, to: text.length + piece.length, look: name });
        text += piece;
      });
      if (!last) text += '\n';
    }
    this.#shown += text.length;
    if (this.#open.length > LONGEST_LINE) {
      const at = writtenOver(this.#open);
      this.#look = lookAfter(this.#open.slice(0, at), this.#look);
      this.#open = this.#open.slice(at);
      if (this.#open.length > LONGEST_LINE) [this.#open, this.#shown, this.#look] = ['', 0, look];
    }
    return { drop, text, marks };
  }

  #print(line: string, look: Look, open: boolean, put: (piece: string, look: Look) => void): Look {
    const whole = open ? line.replace(HALF, '') : line;
    const at = writtenOver(whole);
    let now = lookAfter(whole.slice(0, at), look);
    const rest = whole.slice(at).replace(/\r+$/, '');
    let done = 0;
    for (const found of rest.matchAll(CODES)) {
      if (found.index > done) put(rest.slice(done, found.index), now);
      done = found.index + found[0].length;
      if (found[1] !== undefined) now = change(now, found[1]);
    }
    if (done < rest.length) put(rest.slice(done), now);
    return now;
  }
}

/** How much of a line was written over: what stands before a carriage return. At the very end, nothing has been yet. */
const writtenOver = (line: string): number => line.replace(/\r+$/, '').lastIndexOf('\r') + 1;

function lookAfter(text: string, look: Look): Look {
  let now = look;
  for (const [, code] of text.matchAll(CODES)) if (code !== undefined) now = change(now, code);
  return now;
}

function nameOf(look: Look): string {
  return [look.colour, look.bold && 'bold', look.dim && 'dim', look.italic && 'italic', look.underline && 'underline'].filter(Boolean).join(' ');
}

function change(look: Look, code: string): Look {
  let next = { ...look };
  const parts = code.split(/[;:]/).map(Number);
  for (let i = 0; i < parts.length; i++) {
    const n = parts[i] ?? 0;
    if (n === 0) next = PLAIN;
    else if (n === 1) next = { ...next, bold: true };
    else if (n === 2) next = { ...next, dim: true };
    else if (n === 3) next = { ...next, italic: true };
    else if (n === 4) next = { ...next, underline: true };
    else if (n === 22) next = { ...next, bold: false, dim: false };
    else if (n === 23) next = { ...next, italic: false };
    else if (n === 24) next = { ...next, underline: false };
    else if (n >= 30 && n <= 37) next = { ...next, colour: COLOURS[n - 30] ?? '' };
    else if (n >= 90 && n <= 97) next = { ...next, colour: n === 90 ? 'grey' : (COLOURS[n - 90] ?? '') };
    else if (n === 39) next = { ...next, colour: '' };
    else if (n === 38 || n === 48) {
      const wide = parts[i + 1] === 2;
      const colour = wide ? near(parts[i + 2] ?? 0, parts[i + 3] ?? 0, parts[i + 4] ?? 0) : fromPalette(parts[i + 2] ?? 0);
      if (n === 38) next = { ...next, colour };
      i += wide ? 4 : 2;
    }
  }
  return next;
}

function fromPalette(n: number): string {
  if (n < 8) return COLOURS[n] ?? '';
  if (n < 16) return n === 8 ? 'grey' : (COLOURS[n - 8] ?? '');
  if (n >= 232) return n < 238 ? 'black' : n < 248 ? 'grey' : 'white';
  const level = (step: number): number => (step ? 55 + step * 40 : 0);
  return near(level(Math.floor((n - 16) / 36)), level(Math.floor((n - 16) / 6) % 6), level((n - 16) % 6));
}

/** The nearest of the colours Sienna has, by hue. */
function near(red: number, green: number, blue: number): string {
  const most = Math.max(red, green, blue);
  const spread = most - Math.min(red, green, blue);
  if (spread < 40) return most < 70 ? 'black' : most < 190 ? 'grey' : 'white';
  const hue = (most === red ? ((green - blue) / spread + 6) % 6 : most === green ? (blue - red) / spread + 2 : (red - green) / spread + 4) * 60;
  return hue < 25 || hue >= 335 ? 'red' : hue < 75 ? 'yellow' : hue < 165 ? 'green' : hue < 200 ? 'cyan' : hue < 265 ? 'blue' : 'magenta';
}
