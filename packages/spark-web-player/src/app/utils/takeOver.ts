import { endKeptAnimations, keepsAnimations } from "../../../../spark-dom/src/utils/keepAnimation";

type Written = Element & { __sdImg?: string; __sdImgRev?: number };

const owners = new WeakMap<HTMLElement, object>();

const UNWRITTEN = -1;

export const takeOver = (el: HTMLElement, owner: object): void => {
  if (owners.has(el) && owners.get(el) !== owner) {
    endKeptAnimations(el);
  }
  owners.set(el, owner);
};

export const leaveToNext = (elements: Iterable<HTMLElement>): void => {
  for (const el of elements) {
    for (let node: Written | null = keepsAnimations(el) ? el : null; node; node = node.parentElement) {
      if (node.__sdImg !== undefined) {
        node.__sdImgRev = UNWRITTEN;
      }
    }
  }
};
