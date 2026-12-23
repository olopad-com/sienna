/** Marks the searched words in what is open, without touching its text. */
export const showFound = (query: string) => (root: HTMLElement): (() => void) => {
  const words = query.trim().split(/\s+/).filter((word) => word.length > 1);
  if (!words.length) return () => undefined;
  const escape = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const phrase = new RegExp(words.map(escape).join('\\s+'), 'giu');
  const any = new RegExp(words.map(escape).join('|'), 'giu');
  let mine: Highlight | undefined;
  const mark = (): void => {
    const wanted = root.textContent.search(phrase) >= 0 ? phrase : any;
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() && ranges.length < 2000) {
      const node = walker.currentNode as Text;
      for (const found of node.data.matchAll(wanted)) {
        const range = new Range();
        range.setStart(node, found.index);
        range.setEnd(node, found.index + found[0].length);
        ranges.push(range);
      }
    }
    mine = new Highlight(...ranges);
    CSS.highlights.set('found', mine);
  };
  mark();
  const watch = new MutationObserver(mark);
  watch.observe(root, { childList: true, subtree: true });
  return () => {
    watch.disconnect();
    // The next page has often drawn its own marks before this one goes.
    if (CSS.highlights.get('found') === mine) CSS.highlights.delete('found');
  };
};

/** The first marked words inside an element. */
export function foundIn(element: Element): Range | undefined {
  return ([...(CSS.highlights.get('found') ?? [])] as Range[]).find((range) => element.contains(range.startContainer));
}
