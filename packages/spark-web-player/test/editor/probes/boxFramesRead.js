const frames = Array.from(document.querySelectorAll("iframe"));
const frame = frames.find((f) => /__player/.test(f.src));
const view = frame?.contentWindow;
if (!view?.__boxFrames) {
  return { read: false, reason: "no recording in the player frame" };
}
await new Promise((resolve) => setTimeout(resolve, 1500));
view.__boxFramesOn = false;
const records = view.__boxFrames;
const blank = (record) => !record.box || record.width === 0 || record.height === 0 || record.pictures === 0;
const blanks = records.filter(blank);
return {
  read: true,
  frames: records.length,
  spanMs: records.length ? Math.round(records[records.length - 1].time - records[0].time) : 0,
  blankFrames: blanks.length,
  firstBlank: blanks[0] ?? null,
};
