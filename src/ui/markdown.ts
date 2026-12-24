import MarkdownIt, { type Env, type StateCore, type Token } from 'markdown-it';
import type { Note, ScratchFile } from '../core/types.ts';
import { lookUp } from '../shared/look-up.ts';
import { wordFor } from '../shared/sorts.ts';
import { fileUrl } from './api.svelte.ts';

/** What the text belongs to, which decides where its links lead. */
export interface Page {
  /** Pictures are shown when they lie in or below this folder. */
  folder?: string;
  /** The notes a link can lead to. */
  notes?: Note[];
  /** It is a memory note itself: "Why" and "How to apply" stand apart, and links to notes that do not exist yet say so. */
  memory?: boolean;
  /** Files of the same conversation, by their path. */
  file?: (path: string) => ScratchFile | null;
  /** A person wrote it, and means every line break. */
  breaks?: boolean;
}

// `html: false`: notes and transcripts can hold anything, and none of it may become markup.
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: false });
const escape = markdown.utils.escapeHtml;
const pageOf = (env: Env | undefined): Page => (env ?? {}) as Page;
const decode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const keyOf = (name: string): string => name.trim().replace(/^\.\//, '').replace(/\.md$/i, '').toLowerCase().replace(/[\s_]+/g, '-');
/** The note that `[[name]]` or `name.md` means. */
export function noteNamed(notes: Note[], name: string): Note | null {
  const key = keyOf(name);
  return notes.find((one) => keyOf(one.file) === key) ?? notes.find((one) => keyOf(one.file.slice(one.file.lastIndexOf('/') + 1)) === key) ?? notes.find((one) => keyOf(one.title) === key) ?? null;
}

/** `[[another-note]]`, the way Claude links notes to each other. */
markdown.inline.ruler.before('link', 'note', (state, silent) => {
  const name = /^\[\[([^\]\n|]{1,120})\]\]/.exec(state.src.slice(state.pos))?.[1];
  if (!name) return false;
  const { notes, memory } = pageOf(state.env);
  const note = notes && noteNamed(notes, name);
  // Elsewhere two brackets can mean anything.
  if (!note && !memory) return false;
  if (!silent) {
    state.push('link_open', 'a', 1).attrs = [['href', `note:${encodeURIComponent(name)}`]];
    state.push('text', '', 0).content = note ? note.title : name.replace(/\.md$/, '').replace(/[-_]/g, ' ');
    state.push('link_close', 'a', -1);
  }
  state.pos += name.length + 4;
  return true;
});
const allowed = markdown.validateLink.bind(markdown);
markdown.validateLink = (url) => url.startsWith('note:') || allowed(url);

/** The start of a link. What leads nowhere from here is not one: it keeps its words, and says its target on hover. */
function linkTo(href: string, { notes = [], memory, file }: Page): string {
  if (/^https?:/i.test(href)) return `<a href="${escape(href)}">`;
  const target = decode(href.replace(/^note:/, '').replace(/#.*$/, ''));
  const written = href.startsWith('note:') || /\.md$/i.test(target);
  const note = written && noteNamed(notes, target);
  if (note) return `<a class="note" href="note:${encodeURIComponent(note.file)}" data-type="${escape(note.type)}" title="${escape(note.summary || note.title)}"><span class="sign"></span>`;
  if (memory && written && !/[\\/]/.test(target.replace(/^\.\//, ''))) return `<a class="note missing" href="note:${encodeURIComponent(target)}" title="Claude refers to this note, but has not written it"><span class="sign"></span>`;
  const own = file?.(target);
  if (own) return `<a class="file" href="own:${encodeURIComponent(own.path)}" title="Open in Sienna"><span class="sign"></span>`;
  return `<a title="${escape(decode(href))}">`;
}
markdown.renderer.rules.link_open = (tokens, index, _options, env) => linkTo(String(tokens[index]!.attrGet('href') ?? ''), pageOf(env));

markdown.renderer.rules.image = (tokens, index, _options, env) => {
  const page = pageOf(env);
  const token = tokens[index]!;
  // `//example.org/a.png` is on the network too. As a path, Windows would look for it on that computer.
  const source = String(token.attrGet('src') ?? '').replace(/^(?:[\\/]|%5C){2}/i, 'https://');
  const text = escape(token.content || source);
  const drive = /^[a-z]:(?:[\\/]|%5C)/i.test(source);
  if ((!drive && /^[a-z][a-z0-9+.-]*:/i.test(source)) || !page.folder) return `${linkTo(source, page)}${text}</a>`;
  const file = drive || source.startsWith('/') ? decode(source) : `${page.folder}/${decode(source)}`;
  return `<img src="${escape(fileUrl(file))}" alt="${text}" loading="lazy" crossorigin="anonymous">`;
};
markdown.renderer.rules.softbreak = (_tokens, _index, _options, env) => (pageOf(env).breaks ? '<br>\n' : '\n');
markdown.renderer.rules.table_open = () => '<div class="table"><table>';
markdown.renderer.rules.table_close = () => '</table></div>';
// A style in the text would be refused: the side a column stands on is a class.
for (const tag of ['th', 'td']) markdown.renderer.rules[`${tag}_open`] = (tokens, index) => {
  const side = /right|center/.exec(String(tokens[index]!.attrGet('style')))?.[0];
  return side ? `<${tag} class="${side}">` : `<${tag}>`;
};
// The page has its own title above, so what is inside begins one level lower.
const lower = (tokens: Token[], index: number): string => `h${Math.min(6, Number(tokens[index]!.tag.slice(1)) + 1)}`;
markdown.renderer.rules.heading_open = (tokens, index) => `<${lower(tokens, index)}>`;
markdown.renderer.rules.heading_close = (tokens, index) => `</${lower(tokens, index)}>\n`;

const EXTENSIONS: Record<string, string> = { typescript: 'ts', javascript: 'js', python: 'py', shell: 'sh', console: 'sh', shellsession: 'sh', powershell: 'ps1', golang: 'go', rust: 'rs', ruby: 'rb', kotlin: 'kt', csharp: 'cs', markdown: 'md' };
/** "TypeScript" for `ts`; what nobody knows is said as it was written. */
export function languageWord(name: string): string {
  const extension = lookUp(EXTENSIONS, name.toLowerCase()) ?? name.toLowerCase();
  if (!extension || extension === 'text' || extension === 'txt' || extension === 'plaintext') return '';
  const word = wordFor({ file: `x.${extension}`, area: 'scratchpad', look: 'text' });
  return extension === 'sh' || extension === 'bash' || extension === 'zsh' ? 'Shell' : word === 'Plain text' ? name : word;
}
function code(text: string, info: string): string {
  const name = /^[\w+#-]+/.exec(info.trim())?.[0] ?? '';
  const shape = !text.trimEnd().includes('\n') ? 'code one' : name ? 'code named' : 'code';
  return `<div class="${shape}"><div class="bar"><span>${escape(languageWord(name))}</span><button type="button" data-copy aria-label="Copy this code" title="Copy"></button></div><pre><code${name ? ` class="language-${escape(name.toLowerCase())}"` : ''}>${escape(text)}</code></pre></div>\n`;
}
markdown.renderer.rules.fence = (tokens, index) => code(tokens[index]!.content, tokens[index]!.info);
markdown.renderer.rules.code_block = (tokens, index) => code(tokens[index]!.content, '');

/** `- [x] done` as a ticked box. */
markdown.core.ruler.push('ticks', ({ tokens, Token }) => {
  for (const [i, token] of tokens.entries()) {
    const [first] = token.children ?? [];
    const found = token.type === 'inline' && tokens[i - 2]?.type === 'list_item_open' && first?.type === 'text' && /^\[([ xX])\]\s+/.exec(first.content);
    if (!found) continue;
    first.content = first.content.slice(found[0].length);
    tokens[i - 2]!.attrJoin('class', 'task');
    const tick = new Token('tick', '', 0);
    tick.meta = { done: found[1] !== ' ' };
    token.children!.unshift(tick);
  }
});
markdown.renderer.rules.tick = (tokens, index) => (tokens[index]!.meta?.done
  ? '<span class="tick done" role="img" aria-label="Done"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.4l2.8 2.8L12 5.4"/></svg></span>'
  : '<span class="tick" role="img" aria-label="Not done"></span>');

/** The words Claude Code asks for in its notes. They hold for everything up to the next such word. */
const REASONS = /^(why|how to apply)$/i;
const LONGEST_LABEL = 34;

/** "**Why:** because" is a label and the text beside it. Only these signs are taken away, never a word. */
function labelled(children: Token[]): { label: string; rest: Token[] } | null {
  const from = children.findIndex((one) => one.type !== 'text' || one.content.trim() !== '');
  const first = children[from];
  if (first?.type === 'text') {
    const plain = /^\s*([^:]+?)\s*:(?:\s+|$)/.exec(first.content);
    if (!plain?.[1] || !REASONS.test(plain[1])) return null;
    first.content = first.content.slice(plain[0].length);
    return { label: plain[1], rest: children.slice(from) };
  }
  if (first?.type !== 'strong_open') return null;
  const end = children.findIndex((one, i) => i > from && one.type === 'strong_close');
  const inside = children.slice(from + 1, end);
  if (end < 0 || !inside.every((one) => one.type === 'text' || one.type === 'code_inline')) return null;
  const words = inside.map((one) => one.content).join('').trim();
  const next = children[end + 1];
  const after = !words.endsWith(':') && next?.type === 'text' && /^\s*:\s*/.exec(next.content);
  const label = words.replace(/\s*:$/, '');
  if ((!words.endsWith(':') && !after) || !/^\p{L}/u.test(label) || label.length > LONGEST_LABEL) return null;
  if (next?.type === 'text') next.content = next.content.slice(after ? after[0].length : 0).trimStart();
  return { label, rest: children.slice(end + 1) };
}

/** Lines of one paragraph that begin with a label of their own. */
function lines(children: Token[]): Token[][] {
  const list: Token[][] = [[]];
  for (const [i, one] of children.entries()) {
    const starts = (one.type === 'softbreak' || one.type === 'hardbreak') && (children[i + 1]?.type === 'strong_open' || (children[i + 1]?.type === 'text' && (!children[i + 1]!.content || /^(why|how to apply)\s*:/i.test(children[i + 1]!.content))));
    if (starts) list.push([]);
    else list.at(-1)!.push(one);
  }
  return list;
}

const isEmpty = (children: Token[]): boolean => children.every((one) => one.type === 'text' && !one.content.trim());

markdown.core.ruler.push('labels', (state: StateCore) => {
  if (!pageOf(state.env).memory) return;
  const { tokens, Token } = state;
  const done: Token[] = [];
  /** How far the label that is open reaches: to the next one, over one more block, or not at all. */
  let open: 'on' | 'next' | null = null;
  const close = (): void => {
    if (open) done.push(new Token('labelled_close', 'div', -1));
    open = null;
  };
  const paragraph = (start: Token, inline: Token, end: Token, children: Token[]): void => {
    const own = Object.assign(new Token('inline', '', 0), { content: inline.content, children, level: inline.level });
    done.push(start, own, end);
  };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type === 'paragraph_open' && token.level === 0) {
      const [inline, end] = [tokens[i + 1]!, tokens[i + 2]!];
      i += 2;
      let plain: Token[] = [];
      const flush = (): void => {
        if (isEmpty(plain)) return;
        paragraph(token, inline, end, plain);
        plain = [];
        if (open === 'next') close();
      };
      for (const line of lines(inline.children ?? [])) {
        const found = labelled(line);
        if (!found) {
          plain.push(...(plain.length ? [new Token('softbreak', 'br', 0)] : []), ...line);
          continue;
        }
        flush();
        close();
        const start = new Token('labelled_open', 'div', 1);
        start.meta = { label: found.label };
        done.push(start);
        const last = found.rest.findLast((one) => one.type !== 'text' || one.content.trim());
        open = REASONS.test(found.label) ? 'on' : !last || (last.type === 'text' && /:\s*$/.test(last.content)) ? 'next' : null;
        if (!isEmpty(found.rest)) paragraph(token, inline, end, found.rest);
        if (!open) done.push(new Token('labelled_close', 'div', -1));
      }
      flush();
      continue;
    }
    if (token.type === 'heading_open' || token.type === 'hr') close();
    // A whole block at once: a list, a table, code.
    do done.push(tokens[i]!); while (!(tokens[i]!.level === 0 && tokens[i]!.nesting <= 0) && ++i < tokens.length);
    if (open === 'next') close();
  }
  close();
  state.tokens = done;
});
markdown.renderer.rules.labelled_open = (tokens, index) => `<div class="labelled"><p class="label">${escape(String(tokens[index]!.meta?.label ?? ''))}<span class="hidden">:</span></p><div class="beside">`;
markdown.renderer.rules.labelled_close = () => '</div></div>\n';

export const toHtml = (text: string, page: Page = {}): string => markdown.render(text, { ...page });
/** One line without its signs. */
export const plainText = (text: string): string => markdown.renderer.renderInlineAsText(markdown.parseInline(text, {})[0]?.children ?? [], markdown.options, {}).trim();

const withoutCode = (text: string): string => text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
/** The notes this text leads to, each once. */
export function linkedIn(text: string, notes: Note[]): Note[] {
  const names = [...withoutCode(text).matchAll(/\[\[([^\]\n|]{1,120})\]\]|\]\(([^)\s]+\.md)(?:#[^)]*)?\)/gi)].map((found) => decode(found[1] ?? found[2] ?? ''));
  return [...new Set(names.map((name) => noteNamed(notes, name)))].filter((note) => note !== null);
}

export interface Listed {
  file: string;
  title: string;
  hook: string;
}
export type ListPart = { type: 'notes'; notes: Listed[] } | { type: 'text'; text: string };

/** `MEMORY.md` as Claude keeps it, one link to a note a line, with whatever else stands between them. */
export function readIndex(text: string): ListPart[] {
  const parts: ListPart[] = [];
  for (const line of text.split('\n')) {
    const last = parts.at(-1);
    const [, title, file, hook = ''] = /^\s*[-*+]\s+\[([^\]]+)\]\(([^)\s]+\.(?:md|txt))\)\s*(?:[—–:-]+\s*)?(.*)$/i.exec(line) ?? [];
    if (title && file) {
      const entry: Listed = { file: decode(file), title: plainText(title), hook: plainText(hook) };
      if (last?.type === 'notes') last.notes.push(entry);
      else parts.push({ type: 'notes', notes: [entry] });
    } else if (last?.type === 'notes' && /^\s{2,}\S/.test(line) && !/^\s*[-*+]\s/.test(line)) {
      // A hook that goes on in the next line.
      const entry = last.notes.at(-1)!;
      entry.hook = `${entry.hook} ${plainText(line)}`.trim();
    } else if (last?.type === 'text') last.text += `\n${line}`;
    else if (line.trim()) parts.push({ type: 'text', text: line });
  }
  return parts.filter((one) => one.type === 'notes' || one.text.trim());
}

/** A first heading that only says the title again. */
export function withoutTitle(text: string, title: string): string {
  const first = /^\s*#\s+(.+?)\s*#*\s*(?:\n|$)/.exec(text);
  return first?.[1] && plainText(first[1]).toLowerCase() === title.toLowerCase() ? text.slice(first[0].length) : text;
}
