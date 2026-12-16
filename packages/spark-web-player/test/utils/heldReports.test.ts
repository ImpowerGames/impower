import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HeldReports, REPORT_HOLD_LIMIT_MS } from "../../src/utils/HeldReports";

const FRAME_MS = 16;

describe("the reports held while a beat is shown (I-3554)", () => {
  let waiting = false;
  let reports: HeldReports;
  let sent: string[];
  const report = (name: string, value = name) => reports.report(name, () => sent.push(value));

  beforeEach(() => {
    vi.useFakeTimers();
    waiting = false;
    sent = [];
    reports = new HeldReports({
      beatWaiting: () => waiting,
      nextFrame: (run) => setTimeout(run, FRAME_MS),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends a report at once outside a display", () => {
    report("executed");
    expect(sent).toEqual(["executed"]);
  });

  it("sends them after the frame that shows the beat, each once and in order", () => {
    reports.hold();
    report("executed");
    report("previewed");
    waiting = true;
    reports.releaseOnceShown();
    vi.advanceTimersByTime(5 * FRAME_MS);
    expect(sent).toEqual([]);
    waiting = false;
    vi.advanceTimersByTime(FRAME_MS + 1);
    expect(sent).toEqual(["executed", "previewed"]);
    vi.advanceTimersByTime(REPORT_HOLD_LIMIT_MS);
    expect(sent).toEqual(["executed", "previewed"]);
    report("executed");
    expect(sent).toHaveLength(3);
  });

  it("sends only the latest of each name", () => {
    reports.hold();
    report("executed", "executed first");
    report("previewed");
    report("executed", "executed last");
    reports.release();
    expect(sent).toEqual(["previewed", "executed last"]);
  });

  it("keeps holding for the display that overtakes another", () => {
    reports.hold();
    report("executed", "overtaken");
    reports.releaseOnceShown();
    reports.hold();
    vi.advanceTimersByTime(3 * FRAME_MS);
    expect(sent).toEqual([]);
    report("executed", "overtaking");
    reports.releaseOnceShown();
    vi.advanceTimersByTime(2 * FRAME_MS);
    expect(sent).toEqual(["overtaking"]);
  });

  it("sends them once the display is shown when a later display stops before it holds", () => {
    const holding = reports.hold();
    report("executed");
    reports.releaseOnceShown(holding);
    vi.advanceTimersByTime(FRAME_MS + 1);
    expect(sent).toEqual(["executed"]);
  });

  it("keeps holding for a later display that holds before the earlier one finishes", () => {
    const earlier = reports.hold();
    report("executed", "earlier");
    reports.hold();
    reports.releaseOnceShown(earlier);
    vi.advanceTimersByTime(3 * FRAME_MS);
    expect(sent).toEqual([]);
  });

  it("sends them at the limit when no display ever finishes, however many overtake", () => {
    reports.hold();
    report("executed", "first");
    for (let at = 0; at < REPORT_HOLD_LIMIT_MS; at += 50) {
      expect(sent).toEqual([]);
      reports.hold();
      report("executed", `${at}`);
      vi.advanceTimersByTime(50);
    }
    expect(sent).toEqual([`${REPORT_HOLD_LIMIT_MS - 50}`]);
  });
});
