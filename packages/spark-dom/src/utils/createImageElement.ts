import { pictureStyleValue } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";

export const createImageElement = (
  parent: HTMLElement,
  property: string,
  background: string,
  imageNames: string,
  srcs: string[],
  applyStyle: (
    el: HTMLElement,
    style: Record<string, string | number | null>,
  ) => void,
): HTMLElement => {
  const doc = parent.ownerDocument;
  const el = doc.createElement("span");
  el.className = "instance";
  el.setAttribute("image", imageNames);
  applyStyle(el, { [property]: pictureStyleValue(property, background) });
  appendImageObjects(el, srcs);
  parent.appendChild(el);
  return el;
};

export const appendImageObjects = (el: HTMLElement, srcs: readonly string[]): void => {
  for (const src of srcs) {
    const img = el.ownerDocument.createElement("img");
    img.className = "object";
    img.setAttribute("src", src);
    el.appendChild(img);
  }
};
