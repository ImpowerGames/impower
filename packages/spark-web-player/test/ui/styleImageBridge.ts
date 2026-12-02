export type StyleImageReport = { element: string; image: string; presence?: string };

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
  keep: (report: StyleImageReport) => boolean = () => true,
): StyleImageReport[] {
  const reports: StyleImageReport[] = [];
  const app = (ui as { app: { emit: (message: any) => unknown } }).app;
  const emit = app.emit.bind(app);
  app.emit = (message: any) => {
    if (message?.method === "ui/style-image" && keep(message.params)) {
      reports.push(message.params);
    }
    return emit(message);
  };
  return reports;
}
