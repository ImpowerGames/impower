const holdsDrawnPicture = (contentEl: HTMLElement): boolean =>
  Array.from(contentEl.children).some((child) => !(child as any).__sdId || child.classList.contains("framed"));

export const leftoverPictures = (
  instructions: readonly { content?: unknown }[],
  drawnBefore: readonly HTMLElement[],
  contentElsOf: (el: HTMLElement) => readonly HTMLElement[],
): HTMLElement[] =>
  instructions.length === 0 || instructions.some((i) => i.content)
    ? []
    : drawnBefore.filter((el) => contentElsOf(el).some(holdsDrawnPicture));
