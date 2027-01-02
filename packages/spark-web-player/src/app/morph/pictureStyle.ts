export const STYLE_KEYS = [
  "width",
  "height",
  "box-sizing",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "background-size",
  "background-position",
  "background-repeat",
  "background-origin",
  "background-clip",
  "background-blend-mode",
  "background-color",
  "background-attachment",
  "image-rendering",
];

export function styleSnapshot(computed: CSSStyleDeclaration, settled: boolean): CSSStyleDeclaration {
  const values = new Map(STYLE_KEYS.map((name) => [name, computed.getPropertyValue(name)]));
  return {
    getPropertyValue: (name: string) => {
      let value = values.get(name);
      if (value === undefined) {
        value = computed.getPropertyValue(name);
        if (settled) values.set(name, value);
      }
      return value;
    },
  } as unknown as CSSStyleDeclaration;
}

export function positioningArea(span: HTMLElement, computed: CSSStyleDeclaration | undefined) {
  const px = (name: string) => Number.parseFloat(computed?.getPropertyValue(name) ?? "");
  const width = px("width");
  const height = px("height");
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    return { width: span.clientWidth, height: span.clientHeight };
  }
  const sum = (...names: string[]) => names.reduce((total, name) => total + (px(name) || 0), 0);
  const borderBox = computed?.getPropertyValue("box-sizing") === "border-box";
  return borderBox
    ? {
        width: width - sum("border-left-width", "border-right-width"),
        height: height - sum("border-top-width", "border-bottom-width"),
      }
    : {
        width: width + sum("padding-left", "padding-right"),
        height: height + sum("padding-top", "padding-bottom"),
      };
}
