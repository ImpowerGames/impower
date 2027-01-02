const NEWEST = 2;

interface Reach {
  laid: number;
  drawn: number;
}

const NOWHERE: Reach = { laid: -Infinity, drawn: -Infinity };

const laidTop = (node: HTMLElement, within: HTMLElement): number => {
  let top = node.offsetTop;
  let at = node.offsetParent as HTMLElement | null;
  while (at && at !== within && within.contains(at)) {
    top += at.clientTop + at.offsetTop;
    at = at.offsetParent as HTMLElement | null;
  }
  return at === within ? top : top - within.offsetTop - within.clientTop;
};

const hasOffsets = (node: Node): node is HTMLElement => "offsetTop" in node;

export const scrollEnd = (el: HTMLElement, entries: readonly HTMLElement[], passes: (child: Element) => boolean, newestFirst?: readonly HTMLElement[]): number => {
  const end = el.scrollHeight - el.clientHeight;
  const view = el.ownerDocument.defaultView;
  if (!view || end <= 0) {
    return end;
  }
  const scrolls = (node: HTMLElement) => {
    const { display, position } = view.getComputedStyle(node);
    return display !== "none" && position !== "fixed" && (position !== "absolute" || el.contains(node.offsetParent));
  };
  const childrenOf = (node: HTMLElement) => Array.from(node.children).filter((child): child is HTMLElement => hasOffsets(child) && !passes(child));
  const boxesIn = (node: HTMLElement): HTMLElement[] =>
    childrenOf(node)
      .filter(scrolls)
      .flatMap((child) => (view.getComputedStyle(child).display === "contents" ? boxesIn(child) : [child]));
  const inLine = (node: HTMLElement) => view.getComputedStyle(node).display === "inline";
  const wordsIn = (node: HTMLElement): Node[] =>
    Array.from(node.childNodes).flatMap((child) => {
      if (child.nodeType === child.TEXT_NODE) {
        return child.nodeValue?.trim() ? [child] : [];
      }
      return child.nodeType === child.ELEMENT_NODE && hasOffsets(child) && !passes(child) && view.getComputedStyle(child).display === "contents" ? wordsIn(child) : [];
    });
  const holdsLines = (node: HTMLElement) => wordsIn(node).length > 0 || boxesIn(node).some((child) => view.getComputedStyle(child).display.startsWith("inline"));
  const padding = Number.parseFloat(view.getComputedStyle(el).paddingBottom) || 0;
  const laid = (node: HTMLElement) => laidTop(node, el) + node.offsetHeight;
  const laidWithRoom = (node: HTMLElement) => laid(node) + (Number.parseFloat(view.getComputedStyle(node).marginBottom) || 0) + padding;
  const last = [...entries.slice(-NEWEST), ...childrenOf(el).slice(-NEWEST)];
  if (!newestFirst && last.some((node) => scrolls(node) && laidWithRoom(node) >= el.scrollHeight - 1)) {
    return end;
  }
  const frame = el.getBoundingClientRect();
  const scale = el.offsetHeight > 0 && frame.height > 0 ? frame.height / el.offsetHeight : 1;
  const placeOf = (bottom: number) => (bottom - frame.top) / scale - el.clientTop + el.scrollTop;
  const endOfWords = (words: Node): number => {
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(words);
    const last = Array.from(range.getClientRects()).reduce<DOMRect | undefined>((low, rect) => (low && low.bottom >= rect.bottom ? low : rect), undefined);
    if (!last) {
      return -Infinity;
    }
    const lineHeight = Number.parseFloat(view.getComputedStyle(words.parentElement!).lineHeight);
    const room = Number.isFinite(lineHeight) ? (lineHeight - last.height / scale) / 2 : 0;
    return placeOf(last.bottom) + room;
  };
  const reachOfWords = (node: HTMLElement, moved: number): Reach[] =>
    wordsIn(node)
      .map(endOfWords)
      .map((drawn) => ({ laid: Math.round(drawn - moved), drawn }));
  const reachOf = (node: HTMLElement): Reach => {
    const own = {
      laid: laid(node),
      drawn: placeOf(node.getBoundingClientRect().bottom),
    };
    const flows = inLine(node);
    if (!flows && (node.scrollHeight <= node.clientHeight || view.getComputedStyle(node).overflowY !== "visible")) {
      return node.offsetHeight > 0 ? own : NOWHERE;
    }
    const reaches = [node.offsetHeight > 0 ? own : NOWHERE, ...boxesIn(node).map(reachOf), ...reachOfWords(node, own.drawn - own.laid)];
    const spilled = node.clientTop + node.scrollHeight - node.offsetHeight;
    if (!flows && holdsLines(node) && !reaches.some(({ drawn }) => drawn >= own.drawn + spilled - 1)) {
      reaches.push({ laid: own.laid + spilled, drawn: own.drawn + spilled });
    }
    return { laid: Math.max(...reaches.map((reach) => reach.laid)), drawn: Math.max(...reaches.map((reach) => reach.drawn)) };
  };
  if (newestFirst) {
    for (const entry of newestFirst) {
      const boxless = view.getComputedStyle(entry).display === "contents";
      const own = (boxless ? boxesIn(entry) : [entry].filter(scrolls)).filter((node) => node.getClientRects().length > 0);
      const words = boxless ? reachOfWords(entry, 0) : [];
      const bottom = Math.max(...own.map((node) => Math.max(reachOf(node).laid, laidWithRoom(node))), ...words.map((reach) => reach.laid + padding));
      if (Number.isFinite(bottom)) {
        return Math.min(end, Math.max(0, bottom - el.clientHeight));
      }
    }
    return 0;
  }
  const boxes = boxesIn(el);
  const words = reachOfWords(el, 0);
  const reaches = [...boxes.map(reachOf), ...words];
  if (!reaches.some(({ drawn }) => drawn >= el.scrollHeight - 1)) {
    return end;
  }
  const lowest = Math.max(...reaches.map((reach) => reach.laid), ...boxes.map(laidWithRoom), ...words.map((reach) => reach.laid + padding));
  const settled = lowest - el.clientHeight;
  return end - settled <= 1 ? end : Math.max(0, settled);
};
