import { playsOn } from "./fadeBegun";

export interface PictureHider {
  element: Element;
  hides(): boolean;
}

const MOVES = ["transform", "translate", "scale", "rotate", "width", "height", "top", "right", "bottom", "left", "inset", "clipPath"];

const CLIPPING = /^(hidden|clip|auto|scroll)$/;

const SCROLLING = /^(auto|scroll)$/;

const UNCLIPPED_DISPLAY = /^(inline|contents|table|table-(?!cell|caption).*)$/;

const SPREADING_FILTER = /blur|drop-shadow|url/;

const POSITIONED = /^(relative|absolute|fixed|sticky)$/;

const EDGE_PIXELS = 2;

const parentOf = (element: Element): Element | null => element.parentElement ?? ((element.getRootNode() as ShadowRoot).host ?? null);

const set = (value: string | undefined): boolean => !!value && value !== "none";

const transparent = ({ opacity }: CSSStyleDeclaration): boolean => Number(opacity || 1) === 0;

export const shrunkAway = ({ scale }: Pick<CSSStyleDeclaration, "scale">): boolean =>
  set(scale) &&
  scale
    .split(" ")
    .slice(0, 2)
    .some((part) => Number.parseFloat(part) === 0);

const percent = (value: string | undefined): number => (value === "0px" ? 0 : value?.endsWith("%") ? Number.parseFloat(value) : NaN);

export function clipsAway(clipPath: string | undefined): boolean {
  const [, shape, body] = /^(inset|circle|ellipse)\(([^()]*)\)$/.exec(clipPath ?? "") ?? [];
  if (!shape) return false;
  if (shape !== "inset") {
    const [radii = ""] = body!.split(/(?:^|\s)at\s/);
    return radii.split(" ").some((radius) => Number.parseFloat(radius) === 0);
  }
  const [top, right = top, bottom = top, left = right] = body!.split(" round ")[0]!.trim().split(/\s+/).map(percent);
  return top! + bottom! >= 100 || left! + right! >= 100;
}

const cutAway = ({ clipPath }: CSSStyleDeclaration): boolean => clipsAway(clipPath);

const boxOf = (element: Element): DOMRect | undefined => {
  const boxes = element.getClientRects?.();
  return boxes?.length === 1 ? boxes[0] : undefined;
};

const sized = (box: DOMRect | undefined): boolean => !box || (box.width > 0 && box.height > 0);

interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Axes {
  x: boolean;
  y: boolean;
  slack: number;
}

const outside = (box: Edges, frame: Edges, { x, y, slack }: Axes): boolean => {
  const across = EDGE_PIXELS + (frame.right - frame.left) * slack;
  const down = EDGE_PIXELS + (frame.bottom - frame.top) * slack;
  return (
    (x && (frame.right <= frame.left || box.right <= frame.left - across || box.left >= frame.right + across)) ||
    (y && (frame.bottom <= frame.top || box.bottom <= frame.top - down || box.top >= frame.bottom + down))
  );
};

const clippingOf = (style: CSSStyleDeclaration): Axes | undefined => {
  if (UNCLIPPED_DISPLAY.test(style.display)) return undefined;
  const margin = style.getPropertyValue("overflow-clip-margin");
  const clips = (overflow: string) => CLIPPING.test(overflow) && (overflow !== "clip" || !margin || margin === "0px");
  const x = clips(style.overflowX);
  const y = clips(style.overflowY);
  return x || y ? { x, y, slack: SCROLLING.test(style.overflowX) || SCROLLING.test(style.overflowY) ? 1 : 0 } : undefined;
};

const holdsFixed = (style: CSSStyleDeclaration): boolean =>
  [style.transform, style.translate, style.scale, style.rotate, style.perspective, style.filter].some(set);

const holds = (position: string, style: CSSStyleDeclaration): boolean =>
  position === "fixed" ? holdsFixed(style) : position !== "absolute" || POSITIONED.test(style.position) || holdsFixed(style);

export function pictureHider(picture: HTMLElement): PictureHider | undefined {
  const view = picture.ownerDocument.defaultView;
  if (!view) return undefined;
  const styleOf = (element: Element) => view.getComputedStyle(element);
  const within = (element: Element): boolean => {
    for (let el: Element | null = picture; el; el = parentOf(el)) if (el === element) return true;
    return false;
  };
  const byStyle = (element: Element, property: string, unseen: (style: CSSStyleDeclaration) => boolean): PictureHider | undefined => {
    const hides = () => unseen(styleOf(element)) && !playsOn(element, [property]);
    return hides() ? { element, hides: () => within(element) && hides() } : undefined;
  };
  if (styleOf(picture).visibility === "hidden") return byStyle(picture, "visibility", (style) => style.visibility === "hidden");

  const chain: Element[] = [];
  const clippers: Element[] = [];
  let position = "static";
  let spreads = false;
  for (let el: Element | null = picture; el; el = parentOf(el)) {
    const style = styleOf(el);
    if (style.display === "none") return byStyle(el, "display", (own) => own.display === "none");
    if (style.display === "contents") continue;
    const hider =
      (transparent(style) && byStyle(el, "opacity", transparent)) ||
      (shrunkAway(style) && byStyle(el, "scale", shrunkAway)) ||
      (cutAway(style) && byStyle(el, "clipPath", cutAway));
    if (hider) return hider;
    const page = el === el.ownerDocument.body || el === el.ownerDocument.documentElement;
    if (el === picture || holds(position, style)) {
      if (el !== picture && !page && !spreads && clippingOf(style)) clippers.push(el);
      position = style.position;
    }
    spreads ||= SPREADING_FILTER.test(style.filter);
    chain.push(el);
  }

  const byPlace = (element: Element, unseen: () => boolean): PictureHider | undefined => {
    const hides = () => unseen() && !chain.some((el) => playsOn(el, MOVES));
    return hides() ? { element, hides: () => within(element) && hides() } : undefined;
  };
  const box = boxOf(picture);
  if (!sized(box)) return byPlace(picture, () => !sized(boxOf(picture)));
  if (!box) return undefined;
  const beyond = (frame: Edges | undefined, axes: Axes | undefined): boolean => {
    const own = boxOf(picture);
    return !!frame && !!axes && !!own && outside(own, frame, axes);
  };
  for (const clipper of clippers) {
    const hider = byPlace(clipper, () => beyond(boxOf(clipper), clippingOf(styleOf(clipper))));
    if (hider) return hider;
  }
  if (spreads) return undefined;
  return byPlace(picture, () => beyond({ left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight }, { x: true, y: true, slack: 0 }));
}
