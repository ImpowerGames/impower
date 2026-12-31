import { describe, expect, test } from "vitest";
import { memoryStory, run, runText } from "./memoryRecordingHarness";

const DATES = `scene start
  Here {os.date("%Y-%m-%d %H:%M:%S")}, there {os.date("!%Y-%m-%d %H:%M:%S")}.
  A day on {os.date("%Y-%m-%d %H:%M", 86400)}, there {os.date("!%Y-%m-%d %H:%M", 86400)}.
  & local date = os.date("*t")
  Parts {date.day} {date.hour} {date.min} {date.wday} {date.yday} {date.isdst}, there {os.date("!*t").hour}.
end
`;

const PLACES: [title: string, localOffset: number, here: string, dayOn: string, parts: string][] = [
  ["ahead of UTC", 19_800, "2026-05-19 05:30:00", "1970-01-02 05:30", "19 5 30 3 139 false"],
  ["behind UTC", -14_400, "2026-05-18 20:00:00", "1970-01-01 20:00", "18 20 0 2 138 false"],
  ["at UTC", 0, "2026-05-19 00:00:00", "1970-01-02 00:00", "19 0 0 3 139 false"],
];

describe("os.date in the host's local time", () => {
  test.for(PLACES)("%s", ([, localOffset, here, dayOn, parts], context) => {
    const story = memoryStory(DATES, context, undefined, localOffset);
    const first = run(story);
    expect(first).toMatchObject({ stop: { kind: "beat" }, ambientReads: 3 });
    expect(JSON.stringify(first.stop)).toContain(`Here ${here}, there 2026-05-19 00:00:00.`);
    expect(runText(story)).toBe(`A day on ${dayOn}, there 1970-01-02 00:00.`);
    expect(runText(story)).toBe(`Parts ${parts}, there 0.`);
  });
});
