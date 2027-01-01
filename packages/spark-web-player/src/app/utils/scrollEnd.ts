const NEWEST = 2;

interface Reach {
  laid: number;
  drawn: number;
}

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

export const scrollEnd = (el: HTMLElement, entries: readonly HTMLElement[], passes: (child: Element) => boolean): number => {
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
  const holdsWords = (node: HTMLElement): boolean =>
    Array.from(node.childNodes).some((child) => child.nodeType === child.TEXT_NODE && Boolean(child.nodeValue?.trim())) ||
    childrenOf(node).some((child) => inLine(child) && holdsWords(child));
  const padding = Number.parseFloat(view.getComputedStyle(el).paddingBottom) || 0;
  const laid = (node: HTMLElement) => laidTop(node, el) + node.offsetHeight;
  const laidWithRoom = (node: HTMLElement) => laid(node) + (Number.parseFloat(view.getComputedStyle(node).marginBottom) || 0) + padding;
  const newest = [...entries.slice(-NEWEST), ...childrenOf(el).slice(-NEWEST)];
  if (newest.some((node) => scrolls(node) && laidWithRoom(node) >= el.scrollHeight - 1)) {
    return end;
  }
  const frame = el.getBoundingClientRect();
  const scale = el.offsetHeight > 0 && frame.height > 0 ? frame.height / el.offsetHeight : 1;
  const reachOf = (node: HTMLElement): Reach => {
    const own = {
      laid: laid(node),
      drawn: (node.getBoundingClientRect().bottom - frame.top) / scale - el.clientTop + el.scrollTop,
    };
    const flows = inLine(node);
    if (!flows && (node.scrollHeight <= node.clientHeight || view.getComputedStyle(node).overflowY !== "visible")) {
      return own;
    }
    const reaches = [own, ...boxesIn(node).map(reachOf)];
    const spilled = node.clientTop + node.scrollHeight - node.offsetHeight;
    if (!flows && holdsWords(node) && !reaches.some(({ drawn }) => drawn >= own.drawn + spilled - 1)) {
      reaches.push({ laid: own.laid + spilled, drawn: own.drawn + spilled });
    }
    return { laid: Math.max(...reaches.map((reach) => reach.laid)), drawn: Math.max(...reaches.map((reach) => reach.drawn)) };
  };
  const boxes = boxesIn(el);
  const reaches = boxes.map(reachOf);
  if (!reaches.some(({ drawn }) => drawn >= el.scrollHeight - 1)) {
    return end;
  }
  const lowest = Math.max(...reaches.map((reach) => reach.laid), ...boxes.map(laidWithRoom));
  return Math.max(0, Math.min(end, lowest - el.clientHeight));
};
