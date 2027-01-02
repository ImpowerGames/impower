import { click, holdLines, lineOver, player, step } from "./pictureOpacityPage";
import "./leavingPage";
import { assetFiles } from "./playerBoot";

for (const [name, file] of [["mia@happy", "happy"], ["mia@angry", "angry"], ["sam@calm", "calm"]] as const) {
  assetFiles.push({ uri: `inmemory:///${name}.png`, type: "image", name, ext: "png", src: `https://example.com/${file}.png`, version: 1 });
}

export interface Shown {
  id: string;
  name: string;
  leaving: boolean;
  presence: string | null;
  shown: number;
  picture: string | null;
  look: Record<string, string>;
  width: number;
  left: number;
}

const goes = ({ leaving, presence }: Shown): boolean => leaving || presence === "hide";

export interface Shot {
  at: number;
  words: string;
  playing: string[];
  seen: Shown[];
}

const elements = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`));

const shownOf = (el: HTMLElement): number => {
  let shown = 1;
  for (let node: HTMLElement | null = el; node && node.id !== "game-ui"; node = node.parentElement) {
    const style = getComputedStyle(node);
    shown *= style.display === "none" || style.visibility === "hidden" ? 0 : Number(style.opacity);
  }
  return shown;
};

const pictureOf = (el: HTMLElement): string | null =>
  [el, ...el.querySelectorAll<HTMLElement>("*")]
    .map((each) => `${getComputedStyle(each).backgroundImage} ${each.getAttribute("src") ?? ""}`)
    .join(" ")
    .match(/example\.com\/(\w+)/)?.[1] ?? null;

const wordsShown = (): string => {
  let words = "";
  for (const root of elements(".content").filter((el) => !el.closest("[data-leaving]"))) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      words += shownOf(node.parentElement!) > 0 ? node.textContent : "";
    }
  }
  return words.trim();
};

const see = (el: HTMLElement, properties: readonly string[]): Shown => {
  const style = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  return {
    id: String((el as any).__sdId),
    name: el.closest("[data-speaker]")?.getAttribute("data-speaker") ?? el.textContent?.trim() ?? "",
    leaving: el.closest("[data-leaving]") != null,
    presence: el.getAttribute("data-presence"),
    shown: shownOf(el),
    picture: pictureOf(el),
    look: Object.fromEntries(properties.map((name) => [name, style.getPropertyValue(name)])),
    width: box.width,
    left: box.left,
  };
};

const moving = () =>
  player().ui._hold.restarting ||
  player().ui._hold.gated ||
  document
    .getAnimations()
    .some((animation) => animation.playState === "running" && Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)));

const playing = (): string[] =>
  document
    .getAnimations()
    .filter(({ playState, effect }) => playState === "running" && Number.isFinite(Number(effect?.getComputedTiming().endTime)))
    .flatMap(({ effect }) => String(((effect as KeyframeEffect).target as any)?.__sdId ?? "") || []);

const endings = new Map<Animation, string[]>();

const noteEndings = () => {
  for (const name of ["finish", "cancel"] as const) {
    const end = Animation.prototype[name];
    Animation.prototype[name] = function (this: Animation) {
      const target = (this.effect as KeyframeEffect | null)?.target as any;
      endings.set(this, [...(endings.get(this) ?? [String(target?.__sdId ?? "")]), `${name} ${this.playState}`]);
      end.call(this);
    };
  }
};

const ended = (): string[][] => [...endings.values()];

const block = (ms: number) => {
  for (const end = performance.now() + ms; performance.now() < end; );
};

const afterPaint = () => new Promise((resolve) => setTimeout(resolve, 0));

async function quickly(
  selector: string,
  { clicks = 2, below = 0.7, properties = [], busy = 0, last, during, half, after = 0, timed = false, over = false }: { clicks?: number; below?: number; properties?: string[]; busy?: number; last?: string; during?: string; half?: boolean; after?: number; timed?: boolean; over?: boolean },
): Promise<{ shots: Shot[]; turns: number[]; missed?: string }> {
  const shots: Shot[] = [];
  const turns: number[] = [];
  let missed: string | undefined;
  const start = performance.now();
  let previous = start;
  const shoot = async () => {
    const now = performance.now();
    await step(now - previous);
    await afterPaint();
    previous = now;
    shots.push({ at: Number(document.timeline.currentTime), words: wordsShown(), playing: playing(), seen: elements(selector).map((el) => see(el, properties)) });
  };
  const until = async (done: () => boolean, what: string) => {
    for (let i = 0; !done() && !missed; i += 1) {
      if (i === 600) {
        missed = what;
      }
      await shoot();
    }
  };
  await shoot();
  if (timed && !half) {
    await until(() => !moving() && shots.at(-1)!.seen.some(({ shown }) => shown > below), "it never came to rest before the hide");
  }
  if (half) {
    click();
    await until(() => shots.at(-1)!.seen.some(({ leaving, shown }) => !leaving && shown > 0.3), "nothing came");
  }
  let before = new Set<string>();
  for (let turn = 0; turn < clicks; turn += 1) {
    if (turn > 0) {
      await until(() => (!over || lineOver()) && shots.at(-1)!.seen.some((each) => (timed || (goes(each) && !before.has(each.id))) && each.shown < below && each.shown > 0.05), "nothing was on its way out");
    }
    before = new Set(shots.at(-1)!.seen.flatMap((each) => (goes(each) ? [each.id] : [])));
    turns.push(shots.length);
    click();
    if (busy > 0) {
      await step(1);
      block(busy);
    }
  }
  if (last) {
    await until(() => elements(last).length > 0, `${last} never came`);
  }
  if (during) {
    await until(() => new Set(shots.flatMap(({ seen }) => seen.filter(({ name }) => name === during).map(({ id }) => id))).size > 1, `${during} never came back`);
    const back = performance.now();
    await until(() => performance.now() - back >= after, "time stood still");
    turns.push(shots.length);
    click();
  }
  for (let i = 0; i < 5; i += 1) {
    await shoot();
  }
  await until(() => !moving() && !shots.at(-1)!.seen.some(({ leaving }) => leaving), "the page never came to rest");
  await shoot();
  return { shots, turns, missed };
}

type SentLine = [params: { time: number }, ops: { params: { time?: number } }[]][];

async function overtaken(selector: string, next?: SentLine): Promise<{ shots: Shot[]; met: number; missed?: string; sent: SentLine }> {
  const { ui } = player();
  const shots: Shot[] = [];
  let missed: string | undefined;
  let previous = performance.now();
  const shoot = async () => {
    const now = performance.now();
    await step(now - previous);
    await afterPaint();
    previous = now;
    shots.push({ at: Number(document.timeline.currentTime), words: wordsShown(), playing: playing(), seen: elements(selector).map((el) => see(el, [])) });
  };
  const until = async (done: () => boolean, what: string) => {
    for (let i = 0; !missed && !done(); i += 1) {
      await shoot();
      if (i === 600) missed = what;
    }
  };
  const applyBatch = ui.applyBatch.bind(ui);
  const sent: SentLine = [];
  await shoot();
  await until(() => lineOver() && !moving(), "the first line never came to rest");
  let met = shots.length;
  if (next) {
    ui.applyBatch = (...args: unknown[]) => {
      applyBatch(...args);
      if (!ui._hold.gated) return;
      met = shots.length;
      ui.onReceiveNotification = () => {};
      ui.applyBatch = () => {};
      const due = performance.now() - next[0]![0].time;
      for (const [params, ops] of next) {
        for (const timed of [params, ...ops.map((op) => op.params)]) {
          if (timed.time !== undefined) timed.time += due;
        }
        applyBatch(params, ops, ui.planBatch(ops));
      }
    };
    click();
  } else {
    click();
    await until(() => lineOver() && shots.at(-1)!.seen[0]!.shown < 0.999, "the hide was never seen");
    ui.applyBatch = (...args: unknown[]) => {
      sent.push(JSON.parse(JSON.stringify(args.slice(0, 2))));
      applyBatch(...args);
    };
    click();
  }
  for (let i = 0; i < 5; i += 1) await shoot();
  await until(() => !moving(), "the page never came to rest");
  return { shots, met, missed, sent };
}

async function look(selector: string, properties: string[] = []): Promise<Shown[]> {
  await step(16);
  return elements(selector).map((el) => see(el, properties));
}

const probe = (window as unknown as { leavingProbe: Record<string, unknown> }).leavingProbe;
Object.assign(probe, { noteEndings, ended, quickly, overtaken, look, click, holdLines });
