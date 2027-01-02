import type { File } from "@impower/sparkdown/src/compiler/types";
import { expect } from "vitest";
import { coordinator, press } from "./reactiveDrivers";
import { createHarness, flushMicrotasks, type UIHarness } from "./uiTestHarness";
import { seconds, wire } from "./wireMessages";

export interface Turn {
  line: string;
  at: number;
}

export interface Motion {
  names: string[];
  elements: string[];
  start: number;
  end: number;
  cut?: number;
  ended?: string[];
}

const TICK = 10;

const elementsEnded = (motion: Motion, ended: ReadonlySet<string>): void => {
  motion.ended = [...new Set([...(motion.ended ?? []), ...motion.elements.filter((id) => ended.has(id))])];
};

const lineOf = (instructions: any): string =>
  Object.entries<any[]>(instructions?.text ?? {})
    .filter(([target]) => !target.startsWith("speakername"))
    .flatMap(([, events]) => events.map((event) => event.text ?? ""))
    .join("")
    .trim() ||
  (instructions?.layout ?? [])
    .filter((event: any) => !event.auto)
    .map(({ control, name, to }: any) => [control, name, ...(to ?? [])].join(" "))
    .join(", ") ||
  Object.keys({ ...instructions?.image, ...instructions?.audio }).join(", ");

const endedBy = ({ method, params }: any): string[] => {
  if (method === "ui/animate") {
    return params?.settle ? params.effects.map(({ element }: any) => element) : [];
  }
  return method === "ui/destroy" || (method === "ui/update" && params.attributes?.["data-presence"] === null) ? [params.element] : [];
};

export class TimedPage {
  now = 0;

  readonly turns: Turn[] = [];

  readonly motions: Motion[] = [];

  readonly sounds: number[] = [];

  protected read = 0;

  protected readonly due: { id: string | number; motion: Motion }[] = [];

  constructor(readonly h: UIHarness) {
    let standing = coordinator(h);
    Object.defineProperty(h.game, "_coordinator", {
      get: () => standing,
      set: (next: any) => {
        standing = next;
        if (next) {
          this.turns.push({ line: lineOf(next._instructions), at: this.now });
        }
      },
    });
  }

  static async open(source: string, { transitions = true, assets = [], holdWordsPainted = false, holdAssets = false, holdPresence = false, composeBeats = true }: { transitions?: boolean; assets?: File[]; holdWordsPainted?: boolean; holdAssets?: boolean; holdPresence?: boolean; composeBeats?: boolean } = {}): Promise<TimedPage> {
    let page: TimedPage | undefined;
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdAnimations: true,
      holdWordsPainted,
      holdAssets,
      holdPresence,
      assets,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = composeBeats;
        game.context.system.transitions = transitions;
        game.context.system.now = () => page?.now ?? 0;
      },
    });
    page = new TimedPage(h);
    await h.ready;
    expect(h.errors).toEqual([]);
    const audio = h.game.module.audio as any;
    audio.isReady = () => true;
    const trigger = audio.triggerAll.bind(audio);
    audio.triggerAll = (ids: number[], at: number) => {
      if (ids.length > 0) {
        page!.sounds.push(at);
      }
      return trigger(ids, at);
    };
    h.game.start();
    await page.hear();
    return page;
  }

  get line(): string {
    return lineOf(coordinator(this.h)?._instructions);
  }

  get finished(): boolean {
    return coordinator(this.h)?._finishedExecution === true;
  }

  at(line: string): number {
    const turn = this.turns.find((each) => each.line === line);
    expect(turn, `${line} in ${JSON.stringify(this.turns)}`).toBeDefined();
    return turn!.at;
  }

  typedAt(text: string): number | undefined {
    return this.h.startedTexts().findLast((each) => each.text === text)?.at;
  }

  async run(ms: number): Promise<void> {
    for (const until = this.now + ms; this.now < until; ) {
      this.now += TICK;
      await this.answer(({ end }) => end <= this.now);
      this.h.game.update({ deltaMS: TICK } as never);
      await this.hear();
    }
  }

  async runTo(line: string, limit = 10_000): Promise<void> {
    for (const until = this.now + limit; this.now < until && this.line !== line; ) {
      await this.run(TICK);
    }
    expect(this.line).toBe(line);
  }

  async click(): Promise<void> {
    await press(this.h, 20);
    await this.hear();
  }

  moving(name: string): Motion[] {
    return this.motions.filter(({ names, end, cut }) => names.includes(name) && Math.min(end, cut ?? Infinity) > this.now);
  }

  protected async answer(when: (motion: Motion) => boolean): Promise<void> {
    for (const { id, motion } of this.due.filter((each) => when(each.motion))) {
      this.due.splice(this.due.findIndex((each) => each.id === id), 1);
      this.h.game.connection.receive({ jsonrpc: "2.0", id, method: "ui/animate", result: motion.elements } as never);
    }
    await flushMicrotasks(30);
  }

  protected async hear(): Promise<void> {
    await flushMicrotasks(40);
    for (; this.read < this.h.messages.length; this.read += 1) {
      const sent = this.h.messages[this.read];
      const start = sent?.params?.time ?? this.now;
      for (const message of wire([sent])) {
        await this.end(new Set(endedBy(message)));
        this.begin(message, start);
      }
    }
  }

  protected async end(ended: Set<string>): Promise<void> {
    const stopped = this.motions.filter(({ end, elements }) => end > this.now && elements.some((id) => ended.has(id)));
    if (stopped.length === 0) {
      return;
    }
    stopped.forEach((motion) => {
      elementsEnded(motion, ended);
      motion.cut ??= this.now;
    });
    await this.answer((motion) => stopped.includes(motion));
  }

  protected begin(message: any, start: number): void {
    if (message?.method !== "ui/animate" || !("id" in message) || message.params.settle) {
      return;
    }
    const { effects } = message.params;
    const parts: any[] = effects.flatMap((effect: any) => effect.animations);
    const lengths = parts.map(({ timing = {} }) =>
      timing.iterations === "infinite" ? Infinity : (seconds(timing.delay) + seconds(timing.duration)) * 1000,
    );
    const motion = {
      names: parts.map((part) => part.$name),
      elements: effects.map((effect: any) => effect.element),
      start,
      end: start + Math.max(0, ...lengths),
    };
    this.motions.push(motion);
    this.due.push({ id: message.id, motion });
  }
}
