import {
  StyleImageMessage,
  type StyleImageParams,
} from "../../../spark-engine/src/game/modules/ui/classes/messages/StyleImageMessage";
import type { IApplication } from "../../src/app/IApplication";

export function cascadeStyleImages(overlay: HTMLElement, imageOf: (el: Element) => string): void {
  const view = overlay.ownerDocument.defaultView!;
  const computed = view.getComputedStyle.bind(view);
  view.getComputedStyle = ((el: Element, pseudo?: string | null) =>
    new Proxy(computed(el, pseudo), {
      get(target, key) {
        if (key === "getPropertyValue") {
          return (name: string) => (name === "--image" ? imageOf(el) : target.getPropertyValue(name));
        }
        return Reflect.get(target, key);
      },
    })) as typeof view.getComputedStyle;
}

export function captureStyleImageReports(
  ui: unknown,
  keep: (report: StyleImageParams) => boolean = () => true,
): StyleImageParams[] {
  const reports: StyleImageParams[] = [];
  const app = (ui as { app: IApplication }).app;
  const emit = app.emit.bind(app);
  app.emit = (message, transfer) => {
    if (StyleImageMessage.type.isNotification(message) && keep(message.params)) {
      reports.push(message.params);
    }
    return emit(message, transfer);
  };
  return reports;
}
