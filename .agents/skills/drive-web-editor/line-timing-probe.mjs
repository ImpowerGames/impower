export function lineProbe(w) {
  if (w.__lineTiming) return "already";
  const doc = w.document;
  const T = (w.__lineTiming = { on: false, click: null, base: null, frames: [], marks: [], nodes: {} });
  const ids = new WeakMap();
  let nextId = 1;
  let last = new Map();
  let standing = new WeakSet();
  let known = new WeakSet();
  let raf = 0;

  new w.PerformanceObserver((list) => {
    for (const mark of list.getEntries()) if (mark.name.startsWith("batch ")) T.marks.push([mark.name, mark.startTime]);
  }).observe({ type: "mark" });

  w.addEventListener(
    "pointerdown",
    (event) => {
      if (!T.on || T.click != null) return;
      T.click = event.timeStamp;
      standing = new WeakSet(doc.getAnimations());
    },
    true,
  );

  const clear = (colour) => colour === "transparent" || /^rgba\(.*, 0\)$/.test(colour);
  const paints = (el, s) =>
    !clear(s.backgroundColor) ||
    s.backgroundImage !== "none" ||
    s.boxShadow !== "none" ||
    ["Top", "Right", "Bottom", "Left"].some((side) => s[`border${side}Style`] !== "none" && parseFloat(s[`border${side}Width`]) > 0 && !clear(s[`border${side}Color`])) ||
    /^(img|canvas|svg|video)$/.test(el.localName) ||
    [...el.childNodes].some((node) => node.nodeType === 3 && node.data.trim());

  const PLACES = ["speakername", "speakerparen", "choice", "backdrop", "portrait"];
  const placeOf = (el) => PLACES.find((name) => el?.classList.contains(name)) ?? (el?.classList.contains("content") ? (el.dataset.kind ?? "content") : "");
  const placeAround = (el) => placeOf(el.closest([...PLACES, "content"].map((name) => `.${name}`).join()));

  const round = (value, places) => Math.round(value * places) / places;

  const read = () => {
    const from = w.performance.now();
    const game = doc.querySelector("#game");
    const view = game.getBoundingClientRect();
    const state = new Map();
    const visit = (el, parent, held) => {
      if (el.localName === "style" || el.classList.contains("styles")) return;
      const s = w.getComputedStyle(el);
      if (s.display === "none") return;
      let id = ids.get(el);
      if (id == null) ids.set(el, (id = nextId++));
      T.nodes[id] ??= `${el.localName}${[...el.classList].map((name) => `.${name}`).join("")}`;
      const opacity = held * Number(s.opacity);
      const box = el.getBoundingClientRect();
      const letter = el.classList.contains("textletter");
      const picture = el.classList.contains("instance") ? el.getAttribute("image") : null;
      const seen = s.visibility === "visible" && opacity > 0 && box.width > 0 && box.height > 0 && box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom;
      const kind = letter ? (el.textContent.trim() ? "letter" : "") : picture != null ? "picture" : paints(el, s) ? "paint" : "";
      state.set(id, [
        id,
        parent,
        round(box.left - view.left, 10),
        round(box.top - view.top, 10),
        round(box.width, 10),
        round(box.height, 10),
        round(opacity, 1000),
        seen ? 1 : 0,
        kind,
        letter ? el.textContent : (picture ?? ""),
        placeOf(el),
      ]);
      if (!letter && picture == null) for (const child of el.children) visit(child, id, opacity);
    };
    for (const el of (doc.querySelector("#game-ui") ?? game).children) visit(el, 0, 1);
    const moving = new Map();
    for (const animation of doc.getAnimations()) {
      const id = ids.get(animation.effect?.target);
      if (id == null || !state.has(id) || animation.playState !== "running") continue;
      const { localTime, delay, endTime } = animation.effect.getComputedTiming();
      if (localTime == null || localTime < delay || localTime >= endTime) continue;
      moving.set(id, standing.has(animation) ? (moving.get(id) ?? 0) : 1);
    }
    const frame = { t: from, raf, moving: [...moving] };
    if (T.click == null) {
      T.base = { ...frame, rows: [...state.values()] };
    } else {
      frame.rows = [...state].filter(([id, row]) => last.get(id)?.join("\n") !== row.join("\n")).map(([, row]) => row);
      frame.gone = [...last.keys()].filter((id) => !state.has(id));
      frame.cost = w.performance.now() - from;
      T.frames.push(frame);
    }
    last = state;
  };

  const pulse = doc.createElement("div");
  pulse.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none;contain:strict";
  doc.body.append(pulse);
  new w.ResizeObserver(() => {
    if (T.on) read();
  }).observe(pulse);
  const step = (now) => {
    raf = now;
    if (T.on) pulse.style.height = pulse.style.height === "1px" ? "2px" : "1px";
    w.requestAnimationFrame(step);
  };
  w.requestAnimationFrame(step);

  T.start = () => {
    Object.assign(T, { click: null, base: null, frames: [], marks: [], nodes: {} });
    last = new Map();
    standing = new WeakSet();
    known = new WeakSet(doc.querySelectorAll("#game .textletter"));
    T.on = true;
  };
  T.stop = () => {
    T.on = false;
    const written = [...doc.querySelectorAll("#game .textletter")].filter((el) => !known.has(el) && el.textContent.trim()).map((el) => placeAround(el));
    const app = w.__assetProbe?.().app;
    const context = app?.audioContext;
    return {
      click: T.click,
      base: T.base,
      frames: T.frames,
      marks: T.marks,
      nodes: T.nodes,
      written,
      sound: { running: context?.state === "running", delayMs: context ? Math.round((context.outputLatency ?? 0) * 10000) / 10 : null },
    };
  };
  return "installed";
}

export function startLine(w) {
  w.__lineTiming.start();
}

export function stopLine(w) {
  return w.__lineTiming.stop();
}

export function lineState(w) {
  const fired = w.__lineTiming.marks.filter(([name]) => name.startsWith("batch fired "));
  return { now: w.performance.now(), click: w.__lineTiming.click, fired: fired.length ? fired[fired.length - 1][1] : null };
}
