const NEWEST = 2;

const laidTop = (node: HTMLElement, within: HTMLElement): number => {
  let top = node.offsetTop;
  let at = node.offsetParent as HTMLElement | null;
  while (at && at !== within && within.contains(at)) {
    top += at.clientTop + at.offsetTop;
    at = at.offsetParent as HTMLElement | null;
  }
  return at === within ? top : top - within.offsetTop - within.clientTop;
};

const boxesIn = (node: HTMLElement, passes: (child: Element) => boolean): HTMLElement[] =>
  Array.from(node.children as HTMLCollectionOf<HTMLElement>)
    .filter((child) => "offsetTop" in child && !passes(child))
    .flatMap((child) => (child.childElementCount > 0 && child.getClientRects().length === 0 ? boxesIn(child, passes) : [child]));

export const scrollEnd = (el: HTMLElement, entries: readonly HTMLElement[], passes: (child: Element) => boolean): number => {
  const end = el.scrollHeight - el.clientHeight;
  const view = el.ownerDocument.defaultView;
  if (!view || end <= 0) {
    return end;
  }
  const frame = el.getBoundingClientRect();
  const scale = el.offsetHeight > 0 && frame.height > 0 ? frame.height / el.offsetHeight : 1;
  const laid = (node: HTMLElement) => laidTop(node, el) + node.offsetHeight;
  const marginOf = (node: HTMLElement) => Number.parseFloat(view.getComputedStyle(node).marginBottom) || 0;
  const padding = Number.parseFloat(view.getComputedStyle(el).paddingBottom) || 0;
  const children = boxesIn(el, passes);
  const newest = [...entries.slice(-NEWEST), ...children.slice(-NEWEST)];
  if (newest.some((node) => laid(node) + marginOf(node) + padding >= el.scrollHeight - 1)) {
    return end;
  }
  const reachOf = (node: HTMLElement): { laid: number; drawn: number } => {
    const reach = {
      laid: laid(node),
      drawn: (node.getBoundingClientRect().bottom - frame.top) / scale - el.clientTop + el.scrollTop,
    };
    if (node.scrollHeight <= node.clientHeight || node.clientHeight === 0 || view.getComputedStyle(node).overflowY !== "visible") {
      return reach;
    }
    if (node.childElementCount === 0) {
      const spilled = Math.max(0, node.clientTop + node.scrollHeight - node.offsetHeight);
      return { laid: reach.laid + spilled, drawn: reach.drawn + spilled };
    }
    const inside = boxesIn(node, passes).map(reachOf);
    return {
      laid: Math.max(reach.laid, ...inside.map((box) => box.laid)),
      drawn: Math.max(reach.drawn, ...inside.map((box) => box.drawn)),
    };
  };
  const reaches = children.map(reachOf);
  if (!reaches.some(({ drawn }) => drawn >= el.scrollHeight - 1)) {
    return end;
  }
  const lowest = Math.max(...reaches.map((reach) => reach.laid), ...children.map((child) => laid(child) + marginOf(child) + padding));
  return Math.max(0, Math.min(end, lowest - el.clientHeight));
};
