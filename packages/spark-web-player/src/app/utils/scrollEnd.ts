const LOWEST = 2;

const FREE = /^(?:absolute|fixed)$/;

const laidTop = (node: HTMLElement, within: HTMLElement): number => {
  let top = node.offsetTop;
  let at = node.offsetParent as HTMLElement | null;
  while (at && at !== within && within.contains(at)) {
    top += at.clientTop + at.offsetTop;
    at = at.offsetParent as HTMLElement | null;
  }
  return at === within ? top : top - within.offsetTop - within.clientTop;
};

export const scrollEnd = (el: HTMLElement, entries: readonly HTMLElement[], passes: (child: Element) => boolean): number => {
  const end = el.scrollHeight - el.clientHeight;
  const view = el.ownerDocument.defaultView;
  if (!view || end <= 0) {
    return end;
  }
  const frame = el.getBoundingClientRect();
  const scale = el.offsetHeight > 0 && frame.height > 0 ? frame.height / el.offsetHeight : 1;
  const laid = (node: HTMLElement) => laidTop(node, el) + node.offsetHeight;
  const drawn = (node: HTMLElement) => (node.getBoundingClientRect().bottom - frame.top) / scale - el.clientTop + el.scrollTop;
  const children = Array.from(el.children as HTMLCollectionOf<HTMLElement>).filter((child) => "offsetTop" in child && !passes(child));
  const lowest = [...entries.slice(-LOWEST), ...children.slice(-LOWEST)];
  if (!lowest.some((node) => drawn(node) >= el.scrollHeight - 1 && drawn(node) > laid(node) + 1)) {
    return end;
  }
  const bottoms = [...children, ...entries].flatMap((child) => {
    const style = view.getComputedStyle(child);
    return style.display === "none" || FREE.test(style.position)
      ? []
      : [laid(child) + (Number.parseFloat(style.marginBottom) || 0)];
  });
  const padding = Number.parseFloat(view.getComputedStyle(el).paddingBottom) || 0;
  return Math.max(0, Math.min(end, Math.max(0, ...bottoms) + padding - el.clientHeight));
};
