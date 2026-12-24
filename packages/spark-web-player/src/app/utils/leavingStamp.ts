import {
  COLOR_SCHEME_ATTRIBUTE,
  LINE_SPEAKER_ATTRIBUTE,
  LINE_VARIANT_ATTRIBUTE,
  SHOWING_ATTRIBUTE,
} from "../../../../spark-dom/src/utils/getStyleContent";
import { LEAVING_ATTRIBUTE, REMOVED } from "../../../../sparkle-style-transformer/src/utils/leavingCondition";

const MARKS = [SHOWING_ATTRIBUTE, LINE_VARIANT_ATTRIBUTE, LINE_SPEAKER_ATTRIBUTE, COLOR_SCHEME_ATTRIBUTE];

export const stampLeaving = (el: Element, root: Element, removed = false): void => {
  el.setAttribute(LEAVING_ATTRIBUTE, removed ? REMOVED : "");
  for (const name of MARKS) {
    const mark = root.getAttribute(name);
    if (mark != null) {
      el.setAttribute(name, mark);
    }
  }
};

export const unstampLeaving = <T extends Element>(el: T): T => {
  if (el.hasAttribute(LEAVING_ATTRIBUTE)) {
    [LEAVING_ATTRIBUTE, ...MARKS].forEach((name) => el.removeAttribute(name));
  }
  return el;
};

export const copyLeaving = (from: Element, to: Element): void => {
  const leaving = from.getAttribute(LEAVING_ATTRIBUTE);
  if (leaving != null) {
    to.setAttribute(LEAVING_ATTRIBUTE, leaving);
  }
};
