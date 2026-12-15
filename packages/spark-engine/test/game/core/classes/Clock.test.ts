import { describe, expect, it } from "vitest";
import { Clock } from "../../../../src/game/core/classes/Clock";

const createHarness = (startSeconds = 0) => {
  let now = startSeconds;
  const pending: (() => void)[] = [];
  const clock = new Clock(
    {
      get currentTime() {
        return now;
      },
    },
    (callback) => {
      pending.push(callback);
      return pending.length;
    },
  );

  const ticks: number[] = [];
  clock.add((c) => ticks.push(c.deltaTime));

  return {
    clock,
    ticks,
    queued: () => pending.length,
    tick(seconds: number) {
      now += seconds;
      pending.shift()?.();
    },
    frame() {
      pending.shift()?.();
    },
    now: () => now,
    setNow(seconds: number) {
      now = seconds;
    },
  };
};

const OVER_BUDGET = 0.02;
const UNDER_BUDGET = 0.01;

const expectOneTick = (ticks: number[], seconds: number) => {
  expect(ticks).toHaveLength(1);
  expect(ticks[0]).toBeCloseTo(seconds, 10);
};

describe("Clock", () => {
  describe("starting and stopping", () => {
    it("is not running before start", () => {
      const { clock } = createHarness();
      expect(clock.running).toBe(false);
    });

    it("runs after start and queues a frame", () => {
      const h = createHarness();
      h.clock.start();
      expect(h.clock.running).toBe(true);
      expect(h.queued()).toBe(1);
    });

    it("anchors start and previous time to the source", () => {
      const h = createHarness(12.5);
      h.clock.start();
      expect(h.clock.startTime).toBe(12.5);
      expect(h.clock.prevTime).toBe(12.5);
    });

    it("does not tick on the frame start schedules", () => {
      const h = createHarness();
      h.clock.start();
      expect(h.ticks).toEqual([]);
    });

    it("stops ticking and stops rescheduling after stop", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(h.ticks).toHaveLength(1);

      h.clock.stop();
      expect(h.clock.running).toBe(false);

      h.tick(OVER_BUDGET);
      expect(h.ticks).toHaveLength(1);
      expect(h.queued()).toBe(0);
    });
  });

  describe("frame budget", () => {
    it("ticks once more than a frame's worth of time has passed", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(h.ticks).toEqual([OVER_BUDGET]);
    });

    it("skips the tick when less than a frame's worth has passed", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(UNDER_BUDGET);
      expect(h.ticks).toEqual([]);
    });

    it("keeps scheduling frames even while skipping ticks", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(UNDER_BUDGET);
      expect(h.ticks).toEqual([]);
      expect(h.queued()).toBe(1);
    });

    it("accumulates skipped time into the next tick", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(UNDER_BUDGET);
      h.tick(UNDER_BUDGET);
      expect(h.ticks).toHaveLength(1);
      expect(h.ticks[0]).toBeCloseTo(UNDER_BUDGET * 2, 10);
    });

    it("honours a raised maxFPS", () => {
      const h = createHarness();
      h.clock.maxFPS = 1000;
      h.clock.start();
      h.tick(0.002);
      expect(h.ticks).toHaveLength(1);
    });

    it("honours a lowered maxFPS", () => {
      const h = createHarness();
      h.clock.maxFPS = 10;
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(h.ticks).toEqual([]);
      h.tick(0.09);
      expect(h.ticks).toHaveLength(1);
    });

    it("removes the limit at maxFPS 0", () => {
      const h = createHarness();
      h.clock.maxFPS = 0;
      h.clock.start();
      h.tick(0.0001);
      expectOneTick(h.ticks, 0.0001);
    });

    it("still does not tick when no time has passed at maxFPS 0", () => {
      const h = createHarness();
      h.clock.maxFPS = 0;
      h.clock.start();
      h.frame();
      expect(h.ticks).toEqual([]);
    });

    it("treats a negative maxFPS as unlimited too", () => {
      const h = createHarness();
      h.clock.maxFPS = -1;
      h.clock.start();
      h.tick(0.0001);
      expectOneTick(h.ticks, 0.0001);
    });

    it("keeps accumulating across many small frames at maxFPS 0", () => {
      const h = createHarness();
      h.clock.maxFPS = 0;
      h.clock.start();
      for (let i = 0; i < 10; i += 1) {
        h.tick(0.001);
      }
      expect(h.clock.elapsedFrames).toBe(10);
      expect(h.clock.elapsedTime).toBeCloseTo(0.01, 10);
    });
  });

  describe("display cadence at the default maxFPS", () => {
    const run = (intervalsMs: number[], startSeconds = 0) => {
      const h = createHarness(startSeconds);
      h.clock.start();
      for (const ms of intervalsMs) {
        h.tick(ms / 1000);
      }
      return h;
    };

    const steady = (hz: number, seconds: number) =>
      Array<number>(Math.round(hz * seconds)).fill(1000 / hz);

    it.each([16.6, 16.66, 16.67, 16.7])(
      "ticks on every %s ms frame of a 60 Hz display",
      (ms) => {
        const h = run(Array<number>(600).fill(ms));
        expect(h.ticks).toHaveLength(600);
        for (const delta of h.ticks) {
          expect(delta).toBeCloseTo(ms / 1000, 10);
        }
      },
    );

    it("ticks on every jittered 60 Hz frame with that frame's own interval", () => {
      const jitter = [16.4, 16.9, 16.5, 17.0, 16.6, 16.8, 16.5, 16.9];
      const h = run(Array.from({ length: 50 }, () => jitter).flat());
      expect(h.ticks).toHaveLength(400);
      h.ticks.forEach((delta, i) => {
        expect(delta).toBeCloseTo(jitter[i % jitter.length]! / 1000, 10);
      });
    });

    it("ticks on every 60 Hz frame whose delivery shifts by 0.3 ms, the first included", () => {
      const shifts = [16.667, 16.367, 16.667];
      const h = run([
        12.6,
        ...Array.from({ length: 200 }, () => shifts).flat(),
      ]);
      expect(h.ticks).toHaveLength(601);
      expect(h.ticks[0]).toBeCloseTo(0.0126, 10);
      for (const delta of h.ticks) {
        expect(delta).toBeLessThan(0.017);
      }
    });

    it("ticks on a first 60 Hz frame that arrives slightly early", () => {
      const h = run([16.2, 17.133333, 16.667]);
      expect(h.ticks).toHaveLength(3);
      expect(h.ticks[0]).toBeCloseTo(0.0162, 10);
    });

    it("ticks on a first frame 13 ms after a restart", () => {
      const h = run(Array<number>(100).fill(16.6));
      h.clock.stop();
      h.frame();
      expect(h.queued()).toBe(0);
      h.clock.start();
      const before = h.ticks.length;
      h.tick(0.013);
      h.tick(0.0167);
      expect(h.ticks.slice(before)).toHaveLength(2);
      expect(h.ticks[before]).toBeCloseTo(0.013, 10);
    });

    it("ticks on every 16.6 ms frame whose delivery phase shifts by 0.4 ms", () => {
      const intervals = Array.from({ length: 600 }, (_, i) =>
        i % 10 === 0 && i > 0 ? 16.6 + ((i / 10) % 2 ? 0.4 : -0.4) : 16.6,
      );
      const h = run(intervals);
      expect(h.ticks).toHaveLength(600);
      for (const delta of h.ticks) {
        expect(delta).toBeLessThan(0.0171);
      }
    });

    it("ticks at most maxFPS / 0.95 times a second on a display just over twice the cap", () => {
      const h = run(steady(125, 10));
      expect(h.ticks.length).toBeGreaterThanOrEqual(600);
      expect(h.ticks.length).toBeLessThanOrEqual(632);
    });

    it("ticks on every frame of a 61 Hz display, within the cap's tolerance", () => {
      const h = run(steady(61, 10));
      expect(h.ticks).toHaveLength(610);
    });

    it("ticks on every frame of a 50 Hz display, slower than the cap", () => {
      const h = run(steady(50, 2));
      expect(h.ticks).toHaveLength(100);
    });

    it.each([72, 75, 90, 100, 105, 110, 144, 165, 240, 360])(
      "holds a %s Hz display to maxFPS ticks a second",
      (hz) => {
        const h = run(steady(hz, 10));
        expect(h.ticks.length).toBeGreaterThanOrEqual(599);
        expect(h.ticks.length).toBeLessThanOrEqual(601);
      },
    );

    it.each([1234.5678, 98765.4321, 700000])(
      "holds a 100 Hz display to maxFPS ticks a second when the clock starts at %s s",
      (startSeconds) => {
        const h = run(steady(100, 10), startSeconds);
        expect(h.ticks.length).toBeGreaterThanOrEqual(599);
        expect(h.ticks.length).toBeLessThanOrEqual(601);
      },
    );

    it("ticks every other frame of a 120 Hz display", () => {
      const h = run(steady(120, 10));
      expect(h.ticks).toHaveLength(600);
      for (const delta of h.ticks) {
        expect(delta).toBeCloseTo(1 / 60, 10);
      }
    });

    it("holds frames arriving 12 ms apart to maxFPS ticks a second", () => {
      const h = run(Array<number>(250).fill(12));
      expect(h.ticks.length).toBeGreaterThanOrEqual(179);
      expect(h.ticks.length).toBeLessThanOrEqual(181);
    });

    it("stays within maxFPS / 0.95 ticks a second on a jittered high-refresh display", () => {
      const pattern = [
        7.55,
        7.55,
        7.55,
        7.55,
        7.55,
        7.55,
        17.2 / 3,
        17.2 / 3,
        17.2 / 3,
      ];
      const h = run(Array.from({ length: 160 }, () => pattern).flat());
      expect(h.ticks.length).toBeGreaterThanOrEqual(599);
      expect(h.ticks.length).toBeLessThanOrEqual(632);
    });

    it("keeps maxFPS after a stall without bunching the frames that follow", () => {
      const h = run([...steady(144, 1), 200, ...steady(144, 1)]);
      const stall = h.ticks.findIndex((d) => d > 0.1);
      const afterStall = h.ticks.slice(stall + 1);
      expect(afterStall.length).toBeGreaterThanOrEqual(60);
      expect(afterStall.length).toBeLessThanOrEqual(62);
      for (const delta of afterStall) {
        expect(delta).toBeGreaterThan(1 / 144);
      }
    });

    it("skips a frame that follows a late frame by less than half an interval", () => {
      const late = 1000 / 60 + 15;
      const h = run([...steady(60, 1), late, 0.6, ...steady(60, 1)]);
      expect(h.ticks.every((delta) => delta >= 1 / 120)).toBe(true);
      expect(h.ticks.length).toBeGreaterThanOrEqual(120);
    });

    const createSyncedHarness = () => {
      let displayNow = 0;
      let audioNow = 3;
      const pending: (() => void)[] = [];
      const clock = new Clock(
        {
          get currentTime() {
            return displayNow;
          },
        },
        (callback) => pending.push(callback),
      );
      const ticks: number[] = [];
      clock.add((c) => ticks.push(c.deltaTime));
      return {
        clock,
        ticks,
        syncAudio() {
          clock.syncToClock({
            get currentTime() {
              return audioNow;
            },
          });
        },
        frame(display: number, audio: number) {
          displayNow = display;
          audioNow = audio;
          pending.shift()?.();
        },
        drain() {
          pending.shift()?.();
        },
      };
    };

    it("skips a frame whose display clock reading is not finite", () => {
      const h = createSyncedHarness();
      h.clock.start();
      h.syncAudio();
      h.frame(0.02, 3.02);
      h.frame(Infinity, 3.04);
      h.frame(0.06, 3.06);
      expect(h.ticks).toHaveLength(2);
      expect(h.ticks[0]).toBeCloseTo(0.02, 10);
      expect(h.ticks[1]).toBeCloseTo(0.04, 10);
    });

    it("refuses a delta source reading that is not a number", () => {
      const h = createSyncedHarness();
      h.clock.start();
      h.syncAudio();
      h.frame(0.02, 3.02);
      h.frame(0.04, NaN);
      h.frame(0.06, 3.06);
      expect(h.ticks).toHaveLength(2);
      expect(h.ticks[0]).toBeCloseTo(0.02, 10);
      expect(h.ticks[1]).toBeCloseTo(0.04, 10);
      expect(h.clock.elapsedTime).toBeCloseTo(0.06, 10);
    });

    it("recovers when the display clock reads NaN as the clock restarts", () => {
      const h = createSyncedHarness();
      h.clock.start();
      h.syncAudio();
      h.frame(0.02, 3.02);
      h.clock.stop();
      h.drain();
      h.frame(NaN, 3.03);
      h.clock.start();
      const before = h.ticks.length;
      h.frame(0.05, 3.05);
      h.frame(0.07, 3.07);
      h.frame(0.09, 3.09);
      expect(h.ticks.slice(before)).toHaveLength(3);
      for (const delta of h.ticks.slice(before)) {
        expect(delta).toBeCloseTo(0.02, 10);
      }
    });

    it("recovers when its only source reads NaN as the clock starts", () => {
      const h = createHarness();
      h.setNow(NaN);
      h.clock.start();
      h.setNow(0);
      h.tick(0.02);
      h.tick(0.02);
      h.tick(0.02);
      expect(h.ticks.length).toBeGreaterThanOrEqual(2);
      for (const delta of h.ticks) {
        expect(delta).toBeCloseTo(0.02, 10);
      }
    });

    it("ticks on every frame of a steady 60 Hz display whose first callbacks are delivered 1 ms late", () => {
      const interval = 1000 / 60;
      const times = Array.from(
        { length: 8 },
        (_, k) => 11.5 + k * interval + (k < 4 ? 1 : 0),
      );
      const h = run(times.map((t, i) => (i === 0 ? t : t - times[i - 1]!)));
      expect(h.ticks).toHaveLength(8);
      expect(h.ticks[4]).toBeCloseTo(0.015667, 5);
    });

    it("ticks on every frame of a steady 60 Hz display whose delivery shifts by 3 ms", () => {
      const interval = 1000 / 60;
      const times = Array.from(
        { length: 600 },
        (_, k) => 16 + k * interval + (Math.floor(k / 4) % 2 ? 3 : 0),
      );
      const h = run(times.map((t, i) => (i === 0 ? t : t - times[i - 1]!)));
      expect(h.ticks).toHaveLength(600);
      for (const delta of h.ticks) {
        expect(delta).toBeLessThan(0.02);
      }
    });

    it("applies a raised maxFPS on the next frame", () => {
      const h = createHarness();
      h.clock.maxFPS = 1;
      h.clock.start();
      h.tick(1.01);
      expect(h.ticks).toHaveLength(1);
      h.clock.maxFPS = 60;
      h.tick(0.02);
      expect(h.ticks).toHaveLength(2);
      expect(h.ticks[1]).toBeCloseTo(0.02, 10);
    });

    it("applies a lowered maxFPS on the next frame", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(0.02);
      expect(h.ticks).toHaveLength(1);
      h.clock.maxFPS = 10;
      h.tick(0.05);
      expect(h.ticks).toHaveLength(1);
      h.tick(0.05);
      expect(h.ticks).toHaveLength(2);
      expect(h.ticks[1]).toBeCloseTo(0.1, 10);
    });
  });

  describe("display cadence with an audio clock", () => {
    const runWithAudio = (
      hz: number,
      frames: number,
      sampleRate: number,
      blockSize: number,
      audioRate = 1,
    ) => {
      const h = createHarness();
      const block = blockSize / sampleRate;
      let audioNow = 2;
      h.clock.start();
      h.clock.syncToClock({
        get currentTime() {
          return audioNow;
        },
      });
      for (let i = 0; i < frames; i += 1) {
        const audioElapsed = (h.now() + 1 / hz) * audioRate;
        audioNow = 2 + Math.floor(audioElapsed / block) * block;
        h.tick(1 / hz);
      }
      return { h, audioAdvance: audioNow - 2 };
    };

    it.each([
      [44100, 128],
      [48000, 128],
      [48000, 512],
    ])(
      "ticks on every 60 Hz frame while the audio clock advances in %s Hz blocks of %s samples",
      (sampleRate, blockSize) => {
        const { h, audioAdvance } = runWithAudio(
          60,
          600,
          sampleRate,
          blockSize,
        );
        expect(h.ticks).toHaveLength(600);
        expect(h.clock.elapsedTime).toBeCloseTo(audioAdvance, 10);
      },
    );

    it("paces by display frames when the audio clock runs slower than the display clock", () => {
      const { h, audioAdvance } = runWithAudio(60, 600, 48000, 512, 0.95);
      expect(h.ticks).toHaveLength(600);
      expect(h.clock.elapsedTime).toBeCloseTo(audioAdvance, 10);
    });

    it("holds a 144 Hz display to maxFPS ticks a second on the audio clock", () => {
      const { h } = runWithAudio(144, 1440, 48000, 512);
      expect(h.ticks.length).toBeGreaterThanOrEqual(599);
      expect(h.ticks.length).toBeLessThanOrEqual(601);
    });

    it("keeps ticking when the display clock jumps back while the audio clock advances", () => {
      const h = createHarness(100);
      let audioNow = 5;
      h.clock.start();
      h.clock.syncToClock({
        get currentTime() {
          return audioNow;
        },
      });
      audioNow += 0.02;
      h.tick(0.02);
      h.setNow(0);
      for (let i = 0; i < 3; i += 1) {
        audioNow += 0.02;
        h.tick(0.02);
      }
      expect(h.ticks).toHaveLength(4);
      for (const delta of h.ticks) {
        expect(delta).toBeCloseTo(0.02, 10);
      }
    });
  });

  describe("speed", () => {
    it("defaults to real time", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(h.clock.deltaTime).toBe(OVER_BUDGET);
    });

    it("scales the delta", () => {
      const h = createHarness();
      h.clock.speed = 2;
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(h.clock.deltaTime).toBeCloseTo(OVER_BUDGET * 2, 10);
    });

    it("freezes time at speed 0 while still ticking", () => {
      const h = createHarness();
      h.clock.speed = 0;
      h.clock.start();
      h.tick(OVER_BUDGET);

      expect(h.ticks).toHaveLength(1);
      expect(h.clock.deltaTime).toBe(0);
      expect(h.clock.elapsedTime).toBe(0);
      expect(h.clock.elapsedFrames).toBe(0);
    });

    it("resumes accumulating when speed is restored", () => {
      const h = createHarness();
      h.clock.speed = 0;
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(h.clock.elapsedFrames).toBe(0);

      h.clock.speed = 1;
      h.tick(OVER_BUDGET);
      expect(h.clock.elapsedFrames).toBe(1);
      expect(h.clock.elapsedTime).toBeCloseTo(OVER_BUDGET, 10);
    });
  });

  describe("derived readings", () => {
    it("reports the delta in milliseconds", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(h.clock.deltaMS).toBeCloseTo(20, 10);
    });

    it("reports the delta in frames", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(1);
      expect(h.clock.deltaFrames).toBe(60);
    });

    it("accumulates elapsed time and frames", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(OVER_BUDGET);
      h.tick(OVER_BUDGET);
      expect(h.clock.elapsedFrames).toBe(2);
      expect(h.clock.elapsedTime).toBeCloseTo(0.04, 10);
    });

    it("reports the average frame rate", () => {
      const h = createHarness();
      h.clock.start();
      h.tick(OVER_BUDGET);
      h.tick(OVER_BUDGET);
      expect(h.clock.currentFPS).toBeCloseTo(50, 10);
    });
  });

  describe("callbacks", () => {
    it("passes the clock to the callback", () => {
      const h = createHarness();
      const seen: Clock[] = [];
      h.clock.add((c) => seen.push(c));
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(seen).toEqual([h.clock]);
    });

    it("runs every registered callback", () => {
      const h = createHarness();
      let a = 0;
      let b = 0;
      h.clock.add(() => (a += 1));
      h.clock.add(() => (b += 1));
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect([a, b]).toEqual([1, 1]);
    });

    it("registers a given callback only once", () => {
      const h = createHarness();
      let calls = 0;
      const callback = () => (calls += 1);
      h.clock.add(callback);
      h.clock.add(callback);
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(calls).toBe(1);
    });

    it("stops running a removed callback", () => {
      const h = createHarness();
      let calls = 0;
      const callback = () => (calls += 1);
      h.clock.add(callback);
      h.clock.start();
      h.tick(OVER_BUDGET);
      expect(calls).toBe(1);

      h.clock.remove(callback);
      h.tick(OVER_BUDGET);
      expect(calls).toBe(1);
    });

    it("drops every callback on dispose", () => {
      const h = createHarness();
      h.clock.start();
      h.clock.dispose();
      h.tick(OVER_BUDGET);
      expect(h.ticks).toEqual([]);
    });
  });

  describe("syncToClock", () => {
    it("does not produce a jump when switching sources", () => {
      const h = createHarness(1000);
      h.clock.start();

      let audioNow = 0.5;
      h.clock.syncToClock({
        get currentTime() {
          return audioNow;
        },
      });

      audioNow += OVER_BUDGET;
      h.tick(OVER_BUDGET);

      expectOneTick(h.ticks, OVER_BUDGET);
    });

    it("keeps advancing on the new source afterwards", () => {
      const h = createHarness(1000);
      h.clock.start();

      let audioNow = 0.5;
      h.clock.syncToClock({
        get currentTime() {
          return audioNow;
        },
      });

      audioNow += OVER_BUDGET;
      h.tick(OVER_BUDGET);
      audioNow += OVER_BUDGET;
      h.tick(OVER_BUDGET);

      expect(h.ticks).toHaveLength(2);
      expect(h.clock.elapsedTime).toBeCloseTo(0.04, 10);
    });
  });
});
