const frames = Array.from(document.querySelectorAll("iframe"));
const frame = frames.find((f) => /__player/.test(f.src));
const view = frame?.contentWindow;
if (!view) {
  return { started: false, reason: "no player frame" };
}
const findBox = (root) => {
  const hit = root.querySelector(".box");
  if (hit) {
    return hit;
  }
  for (const el of root.querySelectorAll("*")) {
    if (el.shadowRoot) {
      const inner = findBox(el.shadowRoot);
      if (inner) {
        return inner;
      }
    }
  }
  return null;
};
const pictureCount = (box) => box.querySelectorAll(".image img, .image canvas, .image svg").length;
const records = [];
view.__boxFrames = records;
view.__boxFramesOn = true;
const step = (time) => {
  if (!view.__boxFramesOn) {
    return;
  }
  const box = findBox(view.document);
  const rect = box?.getBoundingClientRect();
  records.push({
    time,
    box: !!box,
    width: rect ? Math.round(rect.width) : 0,
    height: rect ? Math.round(rect.height) : 0,
    pictures: box ? pictureCount(box) : 0,
  });
  view.requestAnimationFrame(step);
};
view.requestAnimationFrame(step);
const box = findBox(view.document);
return { started: true, box: !!box, pictures: box ? pictureCount(box) : 0 };
