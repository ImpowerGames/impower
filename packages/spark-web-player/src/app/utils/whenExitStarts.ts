export const whenExitStarts = (
  el: HTMLElement,
  exits: readonly Animation[],
  run: () => void,
): void => {
  const doc = el.ownerDocument;
  const view = doc.defaultView;
  const startOf = (exit: Animation, now: number) =>
    exit.startTime != null
      ? Number(exit.startTime)
      : exit.currentTime != null
        ? now - Number(exit.currentTime) / exit.playbackRate
        : NaN;
  const check = () => {
    if (!el.isConnected) {
      return;
    }
    const now = Number(doc.timeline?.currentTime);
    const starts = exits
      .map(
        (exit) =>
          startOf(exit, now) + Number(exit.effect?.getTiming?.().delay ?? 0),
      )
      .filter((at) => Number.isFinite(at));
    const at = starts.length > 0 ? Math.min(...starts) : -Infinity;
    if (!(now < at)) {
      run();
      return;
    }
    if (view?.requestAnimationFrame) {
      view.requestAnimationFrame(check);
    } else {
      setTimeout(check, Math.max(1, at - now));
    }
  };
  check();
};
