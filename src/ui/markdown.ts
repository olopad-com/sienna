import MarkdownIt from 'markdown-it';
import { fileUrl } from './api.svelte.ts';

// `html: false`: notes and transcripts can hold anything, and none of it may become markup.
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: false });

/** `[[another-note]]`, the way Claude links notes to each other. */
markdown.inline.ruler.before('link', 'note', (state, silent) => {
  const found = /^\[\[([^\]\n|]{1,120})\]\]/.exec(state.src.slice(state.pos));
  if (!found?.[1]) return false;
  if (!silent) {
    state.push('link_open', 'a', 1).attrs = [['href', `note:${encodeURIComponent(found[1])}`]];
    state.push('text', '', 0).content = found[1].replace(/\.md$/, '').replace(/[-_]/g, ' ');
    state.push('link_close', 'a', -1);
  }
  state.pos += found[0].length;
  return true;
});
const allowed = markdown.validateLink.bind(markdown);
markdown.validateLink = (url) => url.startsWith('note:') || allowed(url);

markdown.renderer.rules.image = (tokens, index, _options, env) => {
  const folder = (env as { folder?: string } | undefined)?.folder;
  const token = tokens[index]!;
  const source = String(token.attrGet('src') ?? '');
  const text = markdown.utils.escapeHtml(token.content || source);
  if (/^[a-z][a-z0-9+.-]*:/i.test(source) || !folder) return `<a href="${markdown.utils.escapeHtml(source)}">${text}</a>`;
  const file = source.startsWith('/') ? source : `${folder}/${decodeURIComponent(source)}`;
  return `<img src="${markdown.utils.escapeHtml(fileUrl(file))}" alt="${text}" loading="lazy">`;
};
markdown.renderer.rules.table_open = () => '<div class="table"><table>';
markdown.renderer.rules.table_close = () => '</table></div>';

export const toHtml = (text: string, folder?: string): string => markdown.render(text, { folder });
