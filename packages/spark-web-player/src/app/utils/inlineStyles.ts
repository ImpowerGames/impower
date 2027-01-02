import { PAGE_TICK_PROPERTY } from "../../../../spark-dom/src/utils/tickWithPage";

export const NOT_STYLES = ["offset", "computedOffset", "easing", "composite", PAGE_TICK_PROPERTY];

type Named = Record<string, string | undefined>;

export const readInlineStyle = ({ style }: HTMLElement, name: string): string =>
  name.startsWith("--") ? style.getPropertyValue(name) : ((style as unknown as Named)[name] ?? "");

export const writeInlineStyle = ({ style }: HTMLElement, name: string, value: string): void => {
  if (name.startsWith("--")) {
    style.setProperty(name, value);
  } else {
    (style as unknown as Named)[name] = value;
  }
};
