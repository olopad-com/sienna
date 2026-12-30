/** What a file is to a person, which decides its icon and colour everywhere. */
import type { Area, FileLook } from '../core/types.ts';
import { lookUp } from './look-up.ts';

export type FileSort = 'media' | 'code' | 'log' | 'data' | 'document' | 'other';
export const SORTS: FileSort[] = ['media', 'code', 'log', 'data', 'document', 'other'];

const LOGS = new Set(['log', 'output', 'out', 'err', 'trace']);
const DATA = new Set(['json', 'jsonl', 'json5', 'csv', 'tsv', 'xml', 'yaml', 'yml', 'toml', 'ini', 'env', 'conf', 'cfg', 'properties', 'lock', 'map', 'sql', 'db', 'sqlite', 'sqlite3', 'xls', 'xlsx', 'ods', 'parquet', 'har', 'plist']);
const DOCUMENTS = new Set(['md', 'markdown', 'mdx', 'txt', 'text', 'rst', 'pdf', 'doc', 'docx', 'odt', 'rtf', 'ppt', 'pptx', 'odp', 'epub', 'tex']);
const CODE: Record<string, string> = {
  ts: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', py: 'Python', php: 'PHP', sh: 'Shell script', bash: 'Shell script', zsh: 'Shell script',
  html: 'Web page', htm: 'Web page', css: 'Style sheet', scss: 'Style sheet', less: 'Style sheet', vue: 'Vue', svelte: 'Svelte', astro: 'Astro', go: 'Go', rs: 'Rust', rb: 'Ruby', java: 'Java', kt: 'Kotlin', swift: 'Swift', c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++', cs: 'C#',
  lua: 'Lua', pl: 'Perl', r: 'R', scala: 'Scala', dart: 'Dart', sol: 'Solidity', tf: 'Terraform', ps1: 'PowerShell', bat: 'Batch file', cmd: 'Batch file', diff: 'Changes', patch: 'Changes', graphql: 'GraphQL', proto: 'Protocol', ipynb: 'Notebook', twig: 'Twig', ex: 'Elixir', exs: 'Elixir',
};
const WORDS: Record<string, string> = {
  md: 'Markdown', markdown: 'Markdown', mdx: 'Markdown', txt: 'Plain text', text: 'Plain text', doc: 'Word', docx: 'Word', odt: 'Text document', ppt: 'Slides', pptx: 'Slides', odp: 'Slides', xls: 'Spreadsheet', xlsx: 'Spreadsheet', ods: 'Spreadsheet',
  yaml: 'YAML', yml: 'YAML', sqlite: 'Database', sqlite3: 'Database', db: 'Database', env: 'Settings', conf: 'Settings', cfg: 'Settings', ini: 'Settings', properties: 'Settings',
  zip: 'Archive', gz: 'Archive', tgz: 'Archive', xz: 'Archive', bz2: 'Archive', '7z': 'Archive', rar: 'Archive', tar: 'Archive', woff: 'Font', woff2: 'Font', ttf: 'Font', otf: 'Font', wasm: 'WebAssembly',
};

export interface Weight {
  sort: FileSort | 'packages';
  bytes: number;
}
/** What fills a folder, the heaviest first. */
export function weigh(files: { file: string; area: Area; look: FileLook; bytes: number; bundle: unknown }[]): Weight[] {
  const sums = new Map<Weight['sort'], number>();
  for (const one of files) {
    const sort = one.bundle ? 'packages' : sortOf(one);
    sums.set(sort, (sums.get(sort) ?? 0) + one.bytes);
  }
  return [...sums].filter(([, bytes]) => bytes > 0).map(([sort, bytes]) => ({ sort, bytes })).sort((a, b) => b.bytes - a.bytes);
}

/** How many files these are. A folder of downloaded packages is one of them here, and counts for all that are in it. */
export const countFiles = (files: { bundle: { files: number } | null }[]): number => files.reduce((sum, one) => sum + (one.bundle?.files ?? 1), 0);

export interface Measured {
  files: number;
  /** Null while only their names were counted. */
  bytes: number | null;
  sorts: Record<FileSort, number>;
  /** When the newest of them was written. With the numbers above, it tells whether anything is new. */
  newest: number;
}
/** How many files of each sort there are. Folders of packages are no files. */
export function countSorts(files: { file: string; area: Area; look: FileLook; bundle: unknown }[]): Record<FileSort, number> {
  const sorts: Record<FileSort, number> = { media: 0, code: 0, log: 0, data: 0, document: 0, other: 0 };
  for (const one of files) if (!one.bundle) sorts[sortOf(one)]++;
  return sorts;
}
export const measure = (files: { file: string; area: Area; look: FileLook; bytes: number; modified: number; bundle: { files: number } | null }[]): Measured => ({
  files: countFiles(files), bytes: files.reduce((sum, one) => sum + one.bytes, 0), sorts: countSorts(files), newest: files.reduce((last, one) => Math.max(last, one.modified), 0),
});
export const NOTHING: Measured = measure([]);
/** Both together. */
export const added = (a: Measured, b: Measured): Measured => ({
  files: a.files + b.files, bytes: a.bytes === null || b.bytes === null ? null : a.bytes + b.bytes, newest: Math.max(a.newest, b.newest),
  sorts: Object.fromEntries(SORTS.map((sort) => [sort, a.sorts[sort] + b.sorts[sort]])) as Record<FileSort, number>,
});

export const extensionOf = (file: string): string => {
  const name = file.slice(file.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1);
};

export function sortOf({ file, area, look }: { file: string; area: Area; look: FileLook }): FileSort {
  if (look === 'image' || look === 'video' || look === 'audio') return 'media';
  const extension = extensionOf(file);
  if (area === 'output' || LOGS.has(extension) || /\.log\.\d+$/i.test(file)) return 'log';
  if (Object.hasOwn(CODE, extension) || /(^|\/)(dockerfile|makefile|jenkinsfile)$/i.test(file)) return 'code';
  if (DATA.has(extension)) return 'data';
  if (DOCUMENTS.has(extension) || look === 'pdf' || look === 'markdown') return 'document';
  return look === 'text' ? 'document' : 'other';
}

/** One or two words for the "Kind" column: "Picture", "TypeScript", "JSON". */
export function wordFor({ file, area, look }: { file: string; area: Area; look: FileLook }): string {
  if (look === 'image') return 'Picture';
  if (look === 'video') return 'Video';
  if (look === 'audio') return 'Sound';
  if (look === 'pdf') return 'PDF';
  if (area === 'output') return 'Command output';
  const extension = extensionOf(file);
  if (sortOf({ file, area, look }) === 'log') return 'Log';
  return lookUp(CODE, extension) ?? lookUp(WORDS, extension) ?? (extension && extension.length < 6 ? extension.toUpperCase() : look === 'binary' ? 'File' : 'Plain text');
}
