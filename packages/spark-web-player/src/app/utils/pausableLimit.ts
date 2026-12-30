export interface PausableClock {
  now(): number;
  lag(now: number): number;
  paused(): boolean;
}

export const pausableLimit = (limitMs: number, clock: PausableClock): (() => boolean) => {
  const storyTime = (now: number) => now - clock.lag(now);
  const began = clock.now();
  const beganInStory = storyTime(began);
  return () => {
    const now = clock.now();
    return clock.paused() ? now >= began + limitMs : storyTime(now) >= beganInStory + limitMs;
  };
};
