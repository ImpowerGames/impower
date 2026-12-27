const PROBE_STYLE = "position:absolute;inset:0;visibility:hidden;pointer-events:none;overflow:hidden;";

export const probed = <T>(
  overlay: HTMLElement | undefined,
  page: { cloneRoot(): HTMLElement } | undefined,
  read: (root: HTMLElement, view: Window) => T,
): T | undefined => {
  const parent = overlay?.parentElement;
  const view = overlay?.ownerDocument.defaultView;
  if (!page || !overlay || !parent || !view) {
    return undefined;
  }
  const root = page.cloneRoot();
  const probe = overlay.ownerDocument.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.setAttribute("inert", "");
  probe.setAttribute("style", PROBE_STYLE);
  probe.appendChild(root);
  parent.appendChild(probe);
  try {
    return read(root, view);
  } finally {
    probe.remove();
  }
};
