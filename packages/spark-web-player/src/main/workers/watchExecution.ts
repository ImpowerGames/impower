export const BUSY_NOTICE_AFTER_MS = 250;

export const BUSY_NOTICE_EVERY_MS = 250;

export interface Headway {
  of: object;
  passed: number;
}

export function watchExecution<Subject>(options: {
  now: () => number;
  afterYield: (callback: () => void) => void;
  headway: (subject: Subject) => Headway;
  notice: (subject: Subject, busyMs: number) => void;
}): (subject: Subject) => void {
  let stretchStart: number | undefined;
  let lastNotice = 0;
  let reached: Headway | undefined;
  return (subject) => {
    const now = options.now();
    const before = reached;
    const headway = options.headway(subject);
    reached = headway;
    if (stretchStart === undefined) {
      stretchStart = now;
      lastNotice = now;
      options.afterYield(() => {
        stretchStart = undefined;
        reached = undefined;
      });
      return;
    }
    if (before?.of === headway.of && headway.passed > before.passed) {
      stretchStart = now;
      lastNotice = now;
      return;
    }
    const busyMs = now - stretchStart;
    if (
      busyMs >= BUSY_NOTICE_AFTER_MS &&
      (lastNotice === stretchStart || now - lastNotice >= BUSY_NOTICE_EVERY_MS)
    ) {
      lastNotice = now;
      options.notice(subject, busyMs);
    }
  };
}
