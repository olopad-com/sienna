/**
 * Which bytes of a file the editor holds, and which of its characters came
 * from where, so that one end can be let go when the other grows.
 */
interface Piece {
  from: number;
  to: number;
  /** Characters and line breaks it takes in the editor. */
  length: number;
  breaks: number;
  /** Ends with a line, so that the text can be cut behind it. */
  whole: boolean;
}

/** Smaller pieces grow before a new one begins. */
const PIECE = 1 << 20;

export class Stretch {
  #pieces: Piece[] = [];

  get from(): number {
    return this.#pieces[0]?.from ?? 0;
  }
  get to(): number {
    return this.#pieces.at(-1)?.to ?? 0;
  }
  get bytes(): number {
    return this.to - this.from;
  }
  /** The last piece has grown enough, and only waits for the end of a line. */
  get isLong(): boolean {
    const last = this.#pieces.at(-1);
    return last !== undefined && !last.whole && last.to - last.from >= PIECE;
  }

  static of(from: number, to: number, text: string): Stretch {
    const one = new Stretch();
    one.#pieces = [pieceOf(from, to, text)];
    return one;
  }

  /** More at the end, of which the first takes the place of the last `drop` characters. */
  add(to: number, text: string, drop: number): void {
    const last = this.#pieces.at(-1);
    if (!last || (last.whole && last.to - last.from >= PIECE)) return void this.#pieces.push(pieceOf(this.to, to, text));
    last.to = to;
    last.length += text.length - drop;
    last.breaks += breaksIn(text);
    last.whole = text ? text.endsWith('\n') : last.whole && !drop;
  }
  put(from: number, text: string): void {
    const next = pieceOf(from, this.from, text);
    const first = this.#pieces[0];
    if (next.whole || !first) return void this.#pieces.unshift(next);
    first.from = from;
    first.length += next.length;
    first.breaks += next.breaks;
  }

  /** Lets go of the start until no more than `most` bytes are left, and says how much that was. */
  cutStart(most: number): { length: number; breaks: number } {
    const gone = { length: 0, breaks: 0 };
    while (this.bytes > most && this.#pieces.length > 1) {
      const first = this.#pieces.shift();
      gone.length += first?.length ?? 0;
      gone.breaks += first?.breaks ?? 0;
    }
    return gone;
  }
  cutEnd(most: number): number {
    let length = 0;
    while (this.bytes > most && this.#pieces.length > 1) length += this.#pieces.pop()?.length ?? 0;
    return length;
  }
}

const pieceOf = (from: number, to: number, text: string): Piece => ({ from, to, length: text.length, breaks: breaksIn(text), whole: text.endsWith('\n') });

export function breaksIn(text: string): number {
  let count = 0;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) count++;
  return count;
}
