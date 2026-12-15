import { MeasureFrame } from "../../../src/app/utils/replicate";

const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

let started = 0;

customElements.define(
  "probe-player",
  class extends HTMLElement {
    connectedCallback() {
      started += 1;
    }
  },
);

const PAGE = `
<style>
@keyframes turn { to { transform: rotate(1turn); } }
html { font-size: 20px; }
#outer { margin-left: 3.3px; margin-top: 5.7px; transform: scale(1.5); transform-origin: 0 0; --tone: rgb(1, 2, 3); color: var(--tone); font: 16px/20px sans-serif; }
probe-player { display: block; width: 600px; height: 300px; }
probe-player #game { position: relative; left: 13.3px; top: 7.6px; width: 400px; height: 200px; container-type: size; }
#stage { position: absolute; inset: 0; }
.row { display: flex; width: 400px; height: 60px; }
.gone { flex: none; width: 100px; height: 50px; overflow: auto; animation: turn 10s linear infinite; transition: opacity 5s linear; opacity: 1; }
.gone.faded { opacity: 0.2; }
.inner { height: 200px; animation: turn 10s linear infinite; }
.sibling { flex: 1; height: 50px; animation: turn 10s linear infinite; transition: opacity 5s linear; }
.row:has(> .gone) .sibling { opacity: 0.5; }
.row > .sibling:first-child { height: 30px; }
.text { width: 120px; }
.below { height: 10px; }
.rem { width: 3rem; height: 1px; }
#game:has(.row.wide) .below { height: 40px; }
#stage:first-child .text { width: 150px; }
</style>
<div id="outer"><probe-player><div id="game">
<div id="stage">
  <style class="own">#stage .text { letter-spacing: 1px; }</style>
  <div class="row"><div class="gone"><div class="inner"></div><input class="field"><video class="clip" preload="none" muted></video></div><div class="sibling"></div></div>
  <div class="text">short</div>
  <div class="worded">iiiiiiiiii</div>
  <div class="rem"></div>
  <div class="below"></div>
</div>
<div id="after"></div>
</div></probe-player></div>`;

async function settledFrame(owner: HTMLElement) {
  const measure = MeasureFrame.for(owner);
  for (let i = 0; i < 100; i++) {
    measure.sync();
    if (measure.settled()) break;
    await frame();
  }
  return measure;
}

async function measure(fontBase64: string) {
  document.body.innerHTML = PAGE;
  const bytes = Uint8Array.from(atob(fontBase64), (c) => c.charCodeAt(0)).buffer;
  const face = new FontFace("Probe", bytes);
  document.fonts.add(face);
  await face.load();
  const stage = document.getElementById("stage") as HTMLElement;
  stage.querySelector<HTMLElement>(".worded")!.style.cssText = "font: 40px Probe, serif; white-space: nowrap; width: fit-content";
  const gone = stage.querySelector(".gone") as HTMLElement;
  const sibling = stage.querySelector(".sibling") as HTMLElement;
  const field = stage.querySelector(".field") as HTMLInputElement;
  const clip = stage.querySelector(".clip") as HTMLVideoElement;
  const media: string[] = [];
  for (const type of ["emptied", "abort", "loadstart", "suspend", "pause"]) clip.addEventListener(type, () => media.push(type));
  await frame();
  gone.classList.add("faded");
  void gone.offsetWidth;
  field.focus();
  gone.scrollTop = 30;
  await frame();
  const startedBefore = started;
  const measured = await settledFrame(stage);
  const animationsOf = () => [...gone.getAnimations({ subtree: true }), ...sibling.getAnimations()];
  const before = animationsOf();
  const times = before.map((animation) => Number(animation.currentTime));
  const scroll = gone.scrollTop;
  const style = document.getElementById("outer")!.outerHTML;
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((list) => records.push(...list));
  observer.observe(document.getElementById("outer")!, { subtree: true, childList: true, attributes: true, characterData: true });
  const replica = measured.replicate(stage, { carried: [], top: stage.closest("probe-player")! });
  replica.align();
  const originals = [stage, ...Array.from(stage.querySelectorAll<HTMLElement>("*"))];
  const still = (el: Element) => {
    for (let at: Element | null = el; at; at = at.parentElement) if (at.getAnimations().length > 0) return false;
    return true;
  };
  const mismatch = Math.max(
    ...originals.flatMap((original) => {
      const twin = replica.of(original)!;
      const a = original.getBoundingClientRect();
      const b = twin.getBoundingClientRect();
      const boxes = [
        original.offsetLeft - twin.offsetLeft,
        original.offsetTop - twin.offsetTop,
        original.offsetWidth - twin.offsetWidth,
        original.offsetHeight - twin.offsetHeight,
        original.scrollTop - twin.scrollTop,
      ];
      const placed = still(original) ? [a.left - b.left, a.top - b.top, a.width - b.width, a.height - b.height] : [];
      return [...boxes, ...placed].map(Math.abs);
    }),
  );
  const twinOf = (selector: string) => replica.of(stage.querySelector(selector)!)!;
  const live = (selector: string) => stage.querySelector<HTMLElement>(selector)!;
  const inherited = [getComputedStyle(twinOf(".text")).color, getComputedStyle(twinOf(".text")).letterSpacing];
  const worded = [twinOf(".worded").offsetWidth, live(".worded").offsetWidth];
  const rem = twinOf(".rem").offsetWidth;
  const positioned = [twinOf(".text").offsetWidth, live(".text").offsetWidth];
  const twinBelow = twinOf(".below");
  const belowBefore = twinBelow.offsetTop;
  twinOf(".row").classList.add("wide");
  const ancestor = [twinBelow.offsetHeight, live(".below").offsetHeight];
  twinOf(".row").classList.remove("wide");
  replica.of(gone)!.remove();
  twinOf(".text").textContent = "a much longer line of text that wraps onto several lines";
  (twinOf(".own") as HTMLStyleElement).textContent = "#stage .text { width: 300px !important; }";
  replica.settleSheets();
  const ownSheet = [twinOf(".text").offsetWidth, live(".text").offsetWidth];
  replica.root.ownerDocument.documentElement.style.fontSize = "40px";
  const rootSize = [twinOf(".rem").offsetWidth, live(".rem").offsetWidth];
  const twinSibling = replica.of(sibling)!;
  const unsettled = Number(getComputedStyle(twinSibling).opacity);
  for (const animation of replica.root.getAnimations({ subtree: true })) animation.cancel();
  const result = {
    mismatch,
    width: twinSibling.offsetWidth,
    height: twinSibling.offsetHeight,
    unsettled,
    opacity: Number(getComputedStyle(twinSibling).opacity),
    reflowed: twinBelow.offsetTop - belowBefore,
    twinMedia: [replica.of(clip)!.getAttribute("src"), (replica.of(clip) as HTMLVideoElement).networkState],
    inherited,
    worded,
    rem,
    positioned,
    ancestor,
    ownSheet,
    rootSize,
    upgraded: started - startedBefore,
    realWidth: sibling.offsetWidth,
  };
  replica.root.ownerDocument.documentElement.style.removeProperty("font-size");
  replica.dispose();
  records.push(...observer.takeRecords());
  observer.disconnect();
  await frame();
  const after = animationsOf();
  const out = {
    ...result,
    animations: before.length,
    kept: before.filter((animation) => after.includes(animation) && animation.playState === "running").length,
    restarted: after.filter((animation, index) => !before.includes(animation) || Number(animation.currentTime) < times[index]!).length,
    transitions: before.filter((animation) => animation.constructor.name === "CSSTransition").length,
    focused: document.activeElement === field,
    scroll: [scroll, gone.scrollTop],
    media,
    mutations: records.length,
    unchanged: document.getElementById("outer")!.outerHTML === style,
    left: measured.document.body.children.length,
  };
  MeasureFrame.release(stage);
  document.fonts.delete(face);
  return out;
}

async function linkSwap() {
  document.body.innerHTML = `<div id="game"><div id="stage"><link rel="stylesheet" href="wide.css"><div class="card"></div></div></div>`;
  const stage = document.getElementById("stage") as HTMLElement;
  const measured = await settledFrame(stage);
  const replica = measured.replicate(stage, { carried: [] });
  replica.align();
  const link = replica.of(stage.querySelector("link")!)!;
  link.setAttribute("href", "wider.css");
  replica.settleSheets();
  const settledAfterSwap = measured.settled();
  for (let i = 0; i < 100 && !measured.settled(); i++) await frame();
  const card = replica.of(stage.querySelector(".card")!)!;
  const result = { settledAfterSwap, settledLater: measured.settled(), copied: card.offsetWidth, live: (stage.querySelector(".card") as HTMLElement).offsetWidth };
  replica.dispose();
  MeasureFrame.release(stage);
  return result;
}

(window as unknown as { replicaProbe: unknown }).replicaProbe = { measure, linkSwap };
