/** Which language a file is in, and its rules, loaded when they are first needed. */
import { HighlightStyle, StreamLanguage, type Language, type StreamParser } from '@codemirror/language';
import { highlightCode, tagHighlighter, tags as t, type Tag } from '@lezer/highlight';
import { lookUp } from '../shared/look-up.ts';

type Loader = () => Promise<Language>;
const old = (load: () => Promise<StreamParser<unknown>>): Loader => () => load().then((parser) => StreamLanguage.define(parser));
const clike = (name: 'c' | 'cpp' | 'java' | 'csharp' | 'kotlin' | 'scala'): Loader => old(() => import('@codemirror/legacy-modes/mode/clike').then((mode) => mode[name]));

const LANGUAGES = {
  javascript: () => import('@codemirror/lang-javascript').then((one) => one.jsxLanguage),
  typescript: () => import('@codemirror/lang-javascript').then((one) => one.typescriptLanguage),
  tsx: () => import('@codemirror/lang-javascript').then((one) => one.tsxLanguage),
  json: () => import('@codemirror/lang-json').then((one) => one.jsonLanguage),
  css: () => import('@codemirror/lang-css').then((one) => one.cssLanguage),
  scss: old(() => import('@codemirror/legacy-modes/mode/css').then((mode) => mode.sCSS)),
  html: () => import('@codemirror/lang-html').then((one) => one.html().language),
  vue: () => import('@codemirror/lang-vue').then((one) => one.vue().language),
  php: () => import('@codemirror/lang-php').then((one) => one.php().language),
  python: () => import('@codemirror/lang-python').then((one) => one.pythonLanguage),
  markdown: () => import('@codemirror/lang-markdown').then((one) => one.markdown().language),
  xml: old(() => import('@codemirror/legacy-modes/mode/xml').then((mode) => mode.xml)),
  shell: old(() => import('@codemirror/legacy-modes/mode/shell').then((mode) => mode.shell)),
  powershell: old(() => import('@codemirror/legacy-modes/mode/powershell').then((mode) => mode.powerShell)),
  sql: old(() => import('@codemirror/legacy-modes/mode/sql').then((mode) => mode.standardSQL)),
  yaml: old(() => import('@codemirror/legacy-modes/mode/yaml').then((mode) => mode.yaml)),
  toml: old(() => import('@codemirror/legacy-modes/mode/toml').then((mode) => mode.toml)),
  settings: old(() => import('@codemirror/legacy-modes/mode/properties').then((mode) => mode.properties)),
  nginx: old(() => import('@codemirror/legacy-modes/mode/nginx').then((mode) => mode.nginx)),
  docker: old(() => import('@codemirror/legacy-modes/mode/dockerfile').then((mode) => mode.dockerFile)),
  diff: old(() => import('@codemirror/legacy-modes/mode/diff').then((mode) => mode.diff)),
  go: old(() => import('@codemirror/legacy-modes/mode/go').then((mode) => mode.go)),
  rust: old(() => import('@codemirror/legacy-modes/mode/rust').then((mode) => mode.rust)),
  ruby: old(() => import('@codemirror/legacy-modes/mode/ruby').then((mode) => mode.ruby)),
  swift: old(() => import('@codemirror/legacy-modes/mode/swift').then((mode) => mode.swift)),
  lua: old(() => import('@codemirror/legacy-modes/mode/lua').then((mode) => mode.lua)),
  c: clike('c'), cpp: clike('cpp'), java: clike('java'), csharp: clike('csharp'), kotlin: clike('kotlin'),
} satisfies Record<string, Loader>;
type Name = keyof typeof LANGUAGES;

const NAMES: Record<string, Name> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', mts: 'typescript', cts: 'typescript', jsonl: 'json', json5: 'json', jsonc: 'json', map: 'json', webmanifest: 'json',
  less: 'scss', htm: 'html', svelte: 'html', astro: 'html', py: 'python', pyi: 'python', md: 'markdown', mdx: 'markdown', svg: 'xml', xsd: 'xml', plist: 'xml',
  sh: 'shell', bash: 'shell', zsh: 'shell', fish: 'shell', console: 'shell', ps1: 'powershell', psm1: 'powershell', yml: 'yaml', ini: 'settings', conf: 'settings', cfg: 'settings', env: 'settings', properties: 'settings',
  dockerfile: 'docker', patch: 'diff', rs: 'rust', rb: 'ruby', h: 'c', cc: 'cpp', hpp: 'cpp', cs: 'csharp', kt: 'kotlin', kts: 'kotlin',
};

const nameFor = (word: string): Name | null => (Object.hasOwn(LANGUAGES, word) ? (word as Name) : (lookUp(NAMES, word) ?? null));

export function languageOf(file: string): Name | null {
  const name = file.slice(file.lastIndexOf('/') + 1).toLowerCase();
  return nameFor(name.slice(name.lastIndexOf('.') + 1)) ?? (name.startsWith('dockerfile') ? 'docker' : null);
}
export const loadLanguage = (name: Name): Promise<Language> => LANGUAGES[name]();

/** One set of colours for code, in the reader and inside notes and conversations. */
const LOOKS: [name: string, tags: Tag[]][] = [
  ['comment', [t.comment, t.meta, t.processingInstruction]],
  ['keyword', [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.self]],
  ['string', [t.string, t.special(t.string), t.regexp, t.attributeValue, t.url, t.inserted]],
  ['number', [t.number, t.bool, t.null, t.atom, t.unit, t.color, t.escape]],
  ['name', [t.function(t.variableName), t.function(t.propertyName), t.macroName, t.heading, t.link]],
  ['type', [t.typeName, t.className, t.namespace, t.tagName, t.angleBracket]],
  ['property', [t.propertyName, t.attributeName, t.labelName, t.definition(t.propertyName)]],
  ['wrong', [t.invalid, t.deleted]],
  ['sign', [t.punctuation, t.operator, t.bracket, t.separator]],
];
export const codeColours = HighlightStyle.define(LOOKS.flatMap(([name, tags]) => tags.map((tag) => ({ tag, color: `var(--code-${name})` }))));
const classes = tagHighlighter(LOOKS.flatMap(([name, tags]) => tags.map((tag) => ({ tag, class: `code-${name}` }))));

const LONGEST = 60_000;

/** Colours the code blocks of a note or an answer once their language is there. */
export const colourCode = (root: HTMLElement): (() => void) => {
  let gone = false;
  const paint = (): void => {
    for (const block of root.querySelectorAll<HTMLElement>('pre > code[class*="language-"]:not([data-done])')) {
      block.dataset.done = '';
      const name = nameFor(/language-([\w+#-]+)/.exec(block.className)?.[1]?.toLowerCase() ?? '');
      const code = block.textContent;
      if (!name || code.length > LONGEST) continue;
      void loadLanguage(name).then((language) => {
        if (gone || block.textContent !== code) return;
        const pieces: Node[] = [];
        highlightCode(code, language.parser.parse(code), classes, (text, className) => {
          if (!className) return void pieces.push(document.createTextNode(text));
          const piece = document.createElement('span');
          piece.className = className;
          piece.textContent = text;
          pieces.push(piece);
        }, () => pieces.push(document.createTextNode('\n')));
        block.replaceChildren(...pieces);
      }, () => undefined);
    }
  };
  paint();
  const watch = new MutationObserver(paint);
  watch.observe(root, { childList: true, subtree: true });
  return () => {
    gone = true;
    watch.disconnect();
  };
};
