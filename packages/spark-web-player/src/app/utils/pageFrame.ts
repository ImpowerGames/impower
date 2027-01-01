export const pageHidden = (page: Document | undefined): boolean => page?.visibilityState === "hidden";

export const onPageFrame = (page: Document, run: (framed: boolean) => void): (() => void) => {
  const view = page.defaultView!;
  let ended = false;
  const cancel = () => {
    ended = true;
    page.removeEventListener("visibilitychange", hide);
  };
  const end = (framed: boolean) => {
    if (!ended) {
      cancel();
      run(framed);
    }
  };
  const hide = () => {
    if (pageHidden(page)) {
      end(false);
    }
  };
  page.addEventListener("visibilitychange", hide);
  view.requestAnimationFrame(() => end(true));
  return cancel;
};
