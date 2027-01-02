import { FAINTEST_PAINTED_OPACITY } from "./BitmapPaint";

export const STAGE_STYLE = `position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;visibility:hidden;opacity:${FAINTEST_PAINTED_OPACITY};pointer-events:none;contain:strict`;

const STAGED_SPAN_STYLE: readonly [string, string][] = [
  ["position", "absolute"],
  ["left", "0px"],
  ["top", "0px"],
  ["width", "64px"],
  ["height", "64px"],
  ["display", "block"],
  ["background-repeat", "no-repeat"],
];

export function styleStaged(span: HTMLElement, painted: boolean): void {
  for (const [name, value] of STAGED_SPAN_STYLE) {
    span.style.setProperty(name, value);
  }
  if (painted) {
    span.style.setProperty("visibility", "visible");
  }
}

export function unstage(span: HTMLElement): void {
  for (const [name] of STAGED_SPAN_STYLE) {
    span.style.removeProperty(name);
  }
  span.style.removeProperty("visibility");
}
