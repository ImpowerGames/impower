type View = Window & typeof globalThis;

export const presentTime = (
  painted: number,
  timeline: AnimationTimeline | null | undefined,
  view: View | null | undefined = globalThis.window,
): number => {
  const Timeline = view?.DocumentTimeline;
  return view && typeof Timeline === "function" && timeline instanceof Timeline
    ? Math.max(painted, view.performance.now())
    : painted;
};
