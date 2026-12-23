/**
 * What a line of a log says about itself. A line counts only when it begins
 * with its level, so that "0 errors" or `error_log` stay what they are.
 */
export type Level = 'error' | 'warn' | 'info' | 'debug';
export interface Seen {
  level: Level | null;
  /** Follows from an error that was already told, when it stands right below one: a trace, or one more `npm ERR!`. */
  soft: boolean;
  /** Where the time ends, 0 without one. It always comes first. */
  time: number;
  word: [from: number, to: number] | null;
  /** Where the message begins. */
  text: number;
}

/** Further in, nothing is a level any more. */
const ENOUGH = 400;
const NOTHING: Seen = { level: null, soft: false, time: 0, word: null, text: 0 };

const WORDS: Record<Level, string[]> = {
  error: ['error', 'err', 'fatal', 'panic', 'critical', 'crit', 'severe', 'alert', 'emerg', 'emergency', 'failed', 'fail', 'failure'],
  warn: ['warning', 'warn', 'wrn'],
  info: ['info', 'inf', 'notice', 'information', 'informational'],
  debug: ['debug', 'dbg', 'trace', 'trc', 'verbose', 'silly'],
};
const LEVELS = new Map(Object.entries(WORDS).flatMap(([level, words]) => words.map((word) => [word, level as Level])));
const LETTERS: Record<string, Level> = { E: 'error', F: 'error', C: 'error', W: 'warn', I: 'info', N: 'info', D: 'debug', T: 'debug', V: 'debug' };
const ANY = [...LEVELS.keys()].sort((a, b) => b.length - a.length).join('|');

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const CLOCK = '\\d{1,2}:\\d{2}(?::\\d{2})?(?:[.,:]\\d{1,9})?(?: ?[AP]M)?';
const DATE = `(?:\\d{4}[-/.]\\d{2}[-/.]\\d{2}|\\d{1,2}[-/.](?:\\d{2}|${MONTH})[-/.]\\d{2,4}|(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),? )?${MONTH} {1,2}\\d{1,2}(?:,? \\d{4})?)`;
const TIME = new RegExp(`^[ \\t]*[[(]?(?:${DATE}(?:[T ,:]{1,2}${CLOCK})?|${CLOCK}|\\d{10}(?:\\d{3}|\\.\\d+)?|\\d+\\.\\d{3,9})(?: ?(?:Z|UTC|[+-]\\d{2}:?\\d{2}))?[\\])]?(?=[\\s|,:-]|$)`);
/** Between the time and the level: a name in brackets, a thread, a number, a program, a line that parts them. */
const FILLING = /^[\s|,:-]*(?:\[[^\]]{0,80}\]|\([^)]{0,80}\)|[\w.$/@-]+\[\d+\]:?|[\w.$/@-]*[\d.$/@-][\w.$/@-]*:?|[\w.$/@-]{1,60}(?=\s*[|:-]\s))[\s|,:-]+/;
const BOXED = new RegExp(`^([[<(]\\s*(?:[\\w .#-]{1,40}[/:])?)(${ANY})\\s*[\\])>]:?`, 'i');
/** Counts that say there was none: `ERROR: 0`, `FAILED 0 of 12`. */
const NONE = '\\s*[:=]\\s*0\\b|\\s+0\\s*$|\\s+SUMMARY:\\s*0\\b|(?<=[Ff]ail(?:ed|ure)?|FAIL(?:ED|URE)?)\\s+0\\b';
/** A value that is not there, as in an object that was printed. `error: none of the pumps` is a sentence, and `SEVERE: null` is how Java says an error without words. */
const NULL = '\\s*(?:null|undefined|false|none)\\s*(?:[,;)}\\]]|$)';
const LOUD = new RegExp(`^(${ANY.toUpperCase()})(?![\\w-]|${NONE})`);
const PLAIN = new RegExp(`^(${ANY})(?![\\w-]|${NONE})`, 'i');
/** Without a time in front, a small word needs a sign that it is meant as a level. */
const SIGNED = new RegExp(`^(${ANY})(?=\\[[\\w-]+\\]:|:(?! ?0\\b|${NULL})|\\s+(?:TS|C|E)\\d{2,5}:|!)`, 'i');
/** Numbers are levels in JSON only: anything can have a level of 50. */
const FIELD = /(?:^|[\s,{])"?(?:level|lvl|severity|loglevel|log_level)"?\s*[:=]\s*"?([A-Za-z]+|(?<="\s*:\s*"?)[1-6]0)\b/;
const GLOG = /^([EFWID])\d{4} (?=\d{2}:\d{2}:\d{2})/;
const LETTER = /^([EFWIDVC])(?=[/:] ?[\w([])(?!\/[A-Z]\b|: ?\d)/;
const RAISED = /^(?:Uncaught |Unhandled )?(?:[\w$]+\.)*[A-Z][\w$]*(?:Error|Exception|Panic|Failure)(?= ?(?:\[[\w ]+\])?:|$)|^Error(?=:)|^Traceback(?= \(most recent)|^Exception(?= in |:)|^Unhandled(?= )|^Segmentation fault|^thread '[^']*'(?: \(\d+\))? (?=panicked)/;
const NPM = /^(?:npm|yarn|pnpm) (ERR!|error|WARN|warn|notice|http|verb|info)(?=\s)/;
const PYTEST = /^E(?= {3})/;
const SIGNS = /^\s*([✖✗✘❌]|[⚠])(?=️?\s)(?!️?\s*0\b)/u;
const FAILED = new RegExp(`^(?:FAIL(?:ED)?(?=\\s+(?!0\\b)\\S)|[Ff]ailed(?= to |:(?! ?0\\b|${NULL})))`);

const levelOf = (word: string): Level | null => LEVELS.get(word.toLowerCase()) ?? { 1: 'debug', 2: 'debug', 3: 'info', 4: 'warn', 5: 'error', 6: 'error' }[/^[1-6]0$/.test(word) ? word.charAt(0) : ''] as Level | undefined ?? null;

/** Reads the start of one line. */
export function readLine(whole: string): Seen {
  const line = whole.length > ENOUGH ? whole.slice(0, ENOUGH) : whole;
  if (!line || !/[A-Za-z✖✗✘❌⚠\d]/.test(line)) return NOTHING;
  const time = TIME.exec(line)?.[0].length ?? 0;
  const found = (level: Level | null, from: number, word: string, soft = false): Seen => {
    const to = from + word.length;
    return { level, soft, time, word: [from, to], text: to + (/^[\])>]?[\s:|-]*/.exec(line.slice(to))?.[0].length ?? 0) };
  };

  let at = time + (/^\s*/.exec(line.slice(time))?.[0].length ?? 0);
  // Something stands between the time and the level in many logs, but never without a time.
  for (let step = 0; step < 5; step++) {
    const rest = line.slice(at);
    const boxed = BOXED.exec(rest);
    if (boxed?.[2] && (time || step === 0)) return found(levelOf(boxed[2]), at + (boxed[1]?.length ?? 0), boxed[2]);
    // `[12] error`, `- WARN`: whatever is loud is meant, a small word only right after the time.
    const word = (LOUD.exec(rest) ?? (time && step < 2 ? PLAIN.exec(rest) : null))?.[1];
    if (word && !(word === 'failed' || word === 'Failed')) return found(levelOf(word), at, word);
    const next = FILLING.exec(rest)?.[0].length;
    if (!next || (!time && rest.charAt(0) !== '[')) break;
    at += next;
  }

  const rest = line.slice(time).replace(/^\s+/, '');
  const from = line.length - rest.length;
  const first = (pattern: RegExp): string | undefined => {
    const match = pattern.exec(rest);
    return match ? (match[1] ?? match[0]) : undefined;
  };
  const glog = first(GLOG) ?? first(LETTER);
  if (glog) return found(LETTERS[glog] ?? null, from, glog);
  const npm = first(NPM);
  if (npm) return found(/^err/i.test(npm) ? 'error' : /^warn/i.test(npm) ? 'warn' : /^(?:verb|http)/.test(npm) ? 'debug' : 'info', from + rest.indexOf(npm), npm, /^err/i.test(npm));
  const raised = first(RAISED);
  if (raised) return found('error', from, raised.trimEnd(), true);
  const signed = first(SIGNED);
  if (signed) return found(levelOf(signed), from, signed);
  const failed = first(FAILED);
  if (failed) return found('error', from, failed);
  if (PYTEST.test(rest)) return found('error', from, 'E', true);
  const sign = SIGNS.exec(line);
  if (sign?.[1]) return found(sign[1] === '⚠' ? 'warn' : 'error', line.indexOf(sign[1]), sign[1]);
  const field = FIELD.exec(line);
  const level = field?.[1] && levelOf(field[1]);
  if (field?.[1] && level) return { level, soft: false, time, word: [field.index + field[0].length - field[1].length, field.index + field[0].length], text: 0 };
  return time ? { ...NOTHING, time, text: from } : NOTHING;
}

const MORE = /^(?:\s+\S|Caused by:|During handling of|The above exception|\.{3} \d+ more)/;

/** Goes through a log from the top, and knows which lines belong to the problem above them. */
export class Problems {
  /** The problem the last line belonged to. */
  #open: 'error' | 'warn' | null = null;

  /** `counts`: a problem of its own, not more about the last one. */
  next(line: string, seen = readLine(line)): { level: Level | null; counts: boolean } {
    const { level, soft } = seen;
    if (soft && this.#open === 'error') return { level, counts: false };
    if (level) {
      this.#open = level === 'error' || level === 'warn' ? level : null;
      return { level, counts: this.#open !== null };
    }
    if (!this.#open || !MORE.test(line.slice(0, ENOUGH))) this.#open = null;
    return { level: this.#open, counts: false };
  }
}

/** Where problems begin in a text. */
export function problemsIn(text: string): { errors: number[]; warnings: number[] } {
  const errors: number[] = [];
  const warnings: number[] = [];
  const log = new Problems();
  for (let at = 0; at < text.length; ) {
    const end = text.indexOf('\n', at);
    const to = end < 0 ? text.length : end;
    const { level, counts } = log.next(text.slice(at, Math.min(to, at + ENOUGH)));
    if (counts) (level === 'error' ? errors : warnings).push(at);
    at = to + 1;
  }
  return { errors, warnings };
}

/** Text files are often logs under another name. */
export function looksLikeLog(text: string): boolean {
  const lines = text.slice(0, 30_000).split('\n', 300).filter((line) => line.trim() !== '');
  const seen = lines.map(readLine);
  const levels = seen.filter((one) => one.level).length;
  return lines.length > 3 && levels > 1 && levels + seen.filter((one) => one.time && !one.level).length >= lines.length / 2;
}
