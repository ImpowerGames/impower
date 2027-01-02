import { BEAT_LEAD_MS } from "../../../src/game/core/utils/sharedClock";
import { coordinator, press } from "./reactiveDrivers";
import { atRest, fades, fadesIn, ids, wire } from "./swapStage";
import { createHarness, flushMicrotasks, type UIHarness } from "./uiTestHarness";

export const SWAP_EVENTS = [
  "a line",
  "a line whose words waited for what leaves",
  "a second turn before the first had ended",
  "a click",
  "a click while a group waited",
  "a line left while a group waited",
  "a pause",
  "a pause while a group waited",
  "a late report",
  "a report given twice",
  "a report for a line already left",
  "a refused report",
] as const;

export type SwapEvent = (typeof SWAP_EVENTS)[number];

export const LINES = 20;

const KINDS: ((n: number) => string[])[] = [
  (n) => [`SAM: W${n}w one more line.`],
  (n) => [`MIA: W${n}w someone else.`],
  (n) => [`W${n}w they walk on.`],
  (n) => [`W${n}w they walk on. >>`],
  (n) => [`SAM: [[show portrait SAM]] W${n}w with a picture.`],
  (n) => [`MIA: [[show portrait MIA over 0.4s wait]] W${n}w after a picture.`],
  (n) => [`& shown = not shown`, `SAM: W${n}w and the badge turns.`],
  (n) => [`& shown = not shown`, `W${n}w and the badge turns.`],
  (n) => [`& mode = "wait"`, `& shown = not shown`, `W${n}w the live one waits.`],
  (n) => [`& mode = nil`, `& shown = not shown`, `W${n}w the live one does not.`],
  (n) => [`& deep = not deep`, `SAM: W${n}w inside the inner group.`],
  (n) => [`& deep = not deep`, `& shown = not shown`, `W${n}w both groups turn.`],
  (n) => [`[[open menu to settings]]`, `W${n}w the page turns.`],
  (n) => [`[[open menu to home]]`, `SAM: W${n}w the page turns back.`],
];

const SOURCE = (lines: readonly string[]) => `override config.ui {
  layouts_initial = { "main", "menu", "home" }
}

define image.SAM {
  src = "https://example.com/sam.png"
}

define image.MIA {
  src = "https://example.com/mia.png"
}

store shown = false
store deep = false
store mode = nil

define style.box {
  transition = "layout 300ms"
}

${fadesIn("override style.main", "badge", "plate", "lamp", "moon", "flag", "bare")}
${fadesIn("override style.stage", "actor")}
${fades("dialogue", "action", "home", "settings")}

replace layout stage {
  cast #swap=wait {
    template.actor {
      portrait #clear { image }
    }
  }
}
replace layout main {
  box #swap=wait {
    content #kind=dialogue #clear { text }
    content #kind=action #clear { text }
  }
  spot #swap=wait {
    if shown then
      badge {
        inner #swap=wait {
          if deep then
            moon { text "Moon" }
          else
            lamp { text "Lamp" }
          end
        }
      }
    else
      plate { text "Plate" }
    end
  }
  live #swap={mode} {
    if shown then
      flag { text "Flag" }
    else
      bare { text "Bare" }
    end
  }
}

layout menu {
  frame #swap=wait {
    slot { home | settings }
  }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

const FRAME_MS = 16;

const randomOf = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

interface Line {
  starts: number[];
  wholes: number;
  sounds: number[];
  disturbed: boolean;
  left: boolean;
}

interface PageElement {
  parent: string | null;
  name: string;
  state: string | null;
  words: string;
  hidden?: boolean;
  waiting?: any;
}

interface Report {
  request: any;
  line: number | undefined;
  at: number;
  fires: number;
  held: Map<string, unknown>;
}

export const textOf = (write: any): string => write.params.instructions.map((event: any) => event.text ?? "").join("");

export const numberOf = (text: string): number | undefined => {
  const found = /W(\d+)w/.exec(text);
  return found ? Number(found[1]) : undefined;
};

export class SwapOrder<Event extends string = SwapEvent> {
  protected readonly random: () => number;

  protected readonly log: string[] = [];

  protected readonly page = new Map<string, PageElement>();

  protected readonly reports: Report[] = [];

  protected readonly answered: Report[] = [];

  protected readonly lines = Array.from({ length: LINES }, (): Line => ({ starts: [], wholes: 0, sounds: [], disturbed: false, left: false }));

  protected h!: UIHarness;

  protected now = 0;

  protected read = 0;

  constructor(
    seed: number,
    protected readonly tellEvent: (event: Event | SwapEvent) => void,
  ) {
    this.random = randomOf(seed);
  }

  async play(): Promise<string | undefined> {
    await this.open();
    const last = LINES - 1;
    for (let turn = 0; turn < 3_000; turn += 1) {
      const line = this.current();
      if (line === last && this.finished) {
        break;
      }
      const chance = this.random();
      if (chance < 0.07 && line === last) {
        await this.clickLast();
      } else if (chance < 0.07 && line !== undefined) {
        await this.click(line, this.finished);
      } else if (chance < 0.09 && line !== undefined && line < last) {
        await this.leave(line);
      } else if (chance < 0.12) {
        await this.pause();
      } else {
        await this.step(this.pick([4, 16, 16, 33, 90]));
      }
    }
    for (let i = 0; i < 40; i += 1) {
      await this.step(100);
    }
    return this.wrong();
  }

  protected get finished(): boolean {
    return Boolean(coordinator(this.h)?._finishedExecution);
  }

  protected get lastTyped(): boolean {
    const { starts, wholes } = this.lines[LINES - 1]!;
    const typed = this.now - (starts.at(-1) ?? Infinity);
    return wholes > 0 || typed >= coordinator(this.h)._instructions.end * 1000 - FRAME_MS;
  }

  protected async clickLast(): Promise<void> {
    this.h.game.update({ deltaMS: 0 } as never);
    await this.hear();
    if (!this.finished || !this.lastTyped) {
      await this.click(LINES - 1, false);
    }
  }

  protected note(event: Event | SwapEvent): void {
    this.tellEvent(event);
  }

  protected script(): string[] {
    return Array.from({ length: LINES }, (_, n) => (n < LINES - 1 ? this.pick(KINDS)(n) : [`SAM: W${n}w the end.`])).flat();
  }

  protected source(script: readonly string[]): string {
    return SOURCE(script);
  }

  protected pick<T>(from: readonly T[]): T {
    return from[Math.floor(this.random() * from.length)]!;
  }

  protected tell(what: string): void {
    this.log.push(`${this.now}: ${what}`);
  }

  protected async open(): Promise<void> {
    const script = this.script();
    this.log.push(...script);
    this.h = createHarness(this.source(script), 0, {
      reactive: true,
      autoOpenAll: false,
      holdWords: true,
      holdPresence: true,
      holdLayout: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
        game.context.system.now = () => this.now;
      },
    });
    await this.h.ready;
    if (this.h.errors.length > 0) {
      throw new Error(this.h.errors.join("\n"));
    }
    this.mount((this.h.game.module.ui as any)._root);
    const audio = this.h.game.module.audio as any;
    let sound = 0;
    audio.schedule = () => (sound += 1);
    audio.isReady = () => true;
    audio.triggerAll = (triggers: number[], at: number) => {
      const line = this.current();
      if (line !== undefined && triggers.some((id) => coordinator(this.h)._audioTriggerIds.includes(id))) {
        this.lines[line]!.sounds.push(at);
        this.tell(`line ${line} sounds at ${at}`);
      }
    };
    this.h.game.start();
    await this.hear();
  }

  protected mount(element: any): void {
    this.page.set(element.id, { parent: element.parent?.id ?? null, name: element.name, state: null, words: "" });
    element.children.forEach((child: any) => this.mount(child));
  }

  protected current(): number | undefined {
    const text = coordinator(this.h)?._instructions?.text ?? {};
    return numberOf(Object.values<any>(text).flat().map((event) => event.text ?? "").join(""));
  }

  protected get waits(): boolean {
    return (this.h.game.module.ui as any).parts.swaps._waiting.size > 0;
  }

  protected get turning(): boolean {
    return (this.h.game.module.ui as any).parts.swaps._groups.size > 0;
  }

  protected async hear(): Promise<void> {
    await flushMicrotasks(30);
    for (; this.read < this.h.messages.length; this.read += 1) {
      const sent = this.h.messages[this.read];
      const fires = sent?.params?.time ?? this.now + BEAT_LEAD_MS;
      const known = this.reports.length;
      wire([sent]).forEach((message) => this.take(message, fires));
      this.reports.slice(known).forEach(({ held }) => this.page.forEach(({ waiting }, id) => held.set(id, waiting)));
    }
  }

  protected take(message: any, fires: number): void {
    const params = message?.params;
    if (message?.method === "ui/create") {
      this.page.set(params.element, { parent: params.parent, name: params.name, state: null, words: "" });
    } else if (message?.method === "ui/destroy") {
      this.page.delete(params.element);
    } else if (message?.method === "ui/update") {
      const element = this.page.get(params.element);
      if (element && params.attributes && "data-swap-state" in params.attributes) {
        element.state = params.attributes["data-swap-state"];
      }
      if (element && params.style && "visibility" in params.style) {
        element.hidden = params.style.visibility === "hidden";
      }
    } else if (message?.method === "ui/write-text") {
      this.write(message);
    } else if (["ui/presence", "ui/layout", "ui/start-words"].includes(message?.method) && "id" in message && !params.settle) {
      const wait = this.pick([5, 60, 240, 300, 300, 900]);
      if (wait === 900) {
        this.note("a late report");
      }
      this.reports.push({ request: message, line: this.current(), at: this.now + wait, fires, held: new Map() });
    }
  }

  protected write(message: any): void {
    const { target, held, instant, instructions, time } = message.params;
    const elements: string[] = message.params.elements ?? [...this.page].flatMap(([id, { name }]) => (name.split(" ").includes(target) ? [id] : []));
    const line = numberOf(textOf(message));
    for (const id of elements) {
      const element = this.page.get(id);
      if (!element) {
        continue;
      }
      element.waiting = held ? message : undefined;
      if (held) {
        continue;
      }
      element.words = textOf(message);
      if (line !== undefined && instant) {
        this.lines[line]!.wholes += 1;
        this.tell(`line ${line} is whole`);
      } else if (line !== undefined) {
        this.start(line, time + (instructions[message.params.shown ?? 0]?.after ?? 0) * 1000);
      }
    }
  }

  protected start(line: number, at: number): void {
    this.lines[line]!.starts.push(at);
    this.tell(`line ${line} types at ${at}`);
  }

  protected async step(ms: number): Promise<void> {
    const until = this.now + ms;
    for (;;) {
      const next = this.reports.findIndex(({ at }) => at <= until);
      if (next < 0) {
        break;
      }
      const [due] = this.reports.splice(next, 1);
      this.now = Math.max(this.now, due!.at);
      await this.answer(due!);
    }
    this.now = until;
    this.h.game.update({ deltaMS: ms } as never);
    await this.hear();
  }

  protected async answer(report: Report): Promise<void> {
    const { request, line } = report;
    if (line !== this.current()) {
      this.note("a report for a line already left");
    }
    if (this.random() < 0.06) {
      this.note("a refused report");
      this.tell(`${request.method} is refused`);
      if (line !== undefined) {
        this.lines[line]!.disturbed = true;
      }
      this.h.game.connection.receive({ jsonrpc: "2.0", id: request.id, method: request.method, error: { code: -32000, message: "refused" } } as never);
    } else {
      this.reply(report);
      this.answered.push(report);
    }
    await this.hear();
    if (this.random() < 0.15) {
      this.note("a report given twice");
      this.reply(this.pick(this.answered.length > 0 ? this.answered : [report]), true);
      await this.hear();
    }
  }

  protected reply({ request, fires, held }: Report, again = false): void {
    const told = { jsonrpc: "2.0", id: request.id, method: request.method };
    const { params } = request;
    if (request.method === "ui/presence") {
      const elements = params.effects.map((effect: any) => effect.element);
      this.h.game.connection.receive({ ...told, result: elements } as never);
    } else if (request.method === "ui/layout") {
      this.h.game.connection.receive({ ...told, result: [] } as never);
    } else {
      const from = params.line ?? fires;
      const starts: Record<string, number> = {};
      const own: Record<string, number> = {};
      for (const { elements, waits, hold = 0, told: known } of params.texts) {
        const start = Math.max(from, fires);
        starts[waits] = Math.max(starts[waits] ?? 0, start);
        for (const id of elements as string[]) {
          own[id] = start;
          const element = this.page.get(id);
          if (!known && element?.waiting && element.waiting === held.get(id) && !again) {
            const line = numberOf(textOf(element.waiting));
            element.words = textOf(element.waiting);
            element.waiting = undefined;
            if (line !== undefined) {
              this.start(line, Math.max(start, from + hold));
              this.note("a line whose words waited for what leaves");
            }
          }
        }
      }
      this.h.game.connection.receive({ ...told, result: { line: from, ...starts, own } } as never);
    }
  }

  protected async click(line: number, finished: boolean): Promise<void> {
    this.note("a click");
    this.noteTurn();
    if (this.waits) {
      this.note("a click while a group waited");
    }
    this.tell(`click on line ${line}`);
    if (!finished) {
      this.lines[line]!.disturbed = true;
    }
    if (line < LINES - 1 || !finished) {
      await press(this.h, 20);
      await this.hear();
    }
  }

  protected async leave(line: number): Promise<void> {
    if (this.waits) {
      this.note("a line left while a group waited");
    }
    this.noteTurn();
    this.lines[line]!.left = true;
    this.tell(`line ${line} is left`);
    this.h.game.clickedToContinue();
    await this.hear();
  }

  protected noteTurn(): void {
    this.note("a line");
    if (this.turning) {
      this.note("a second turn before the first had ended");
    }
  }

  protected async pause(): Promise<void> {
    this.note("a pause");
    if (this.waits) {
      this.note("a pause while a group waited");
    }
    const line = this.current();
    if (line !== undefined) {
      this.lines[line]!.disturbed = true;
    }
    this.h.game.pause();
    const ms = this.pick([40, 250, 1200]);
    this.tell(`paused for ${ms}`);
    this.now += ms;
    if (line !== undefined) {
      this.lines[line]!.starts = this.lines[line]!.starts.map((at) => at + ms);
    }
    for (const report of this.reports) {
      report.at += ms;
      report.fires += ms;
    }
    this.h.game.unpause();
    await this.hear();
  }

  protected attached(id: string): boolean {
    for (let at: string | null = id, depth = 0; depth < 50; depth += 1) {
      const element = this.page.get(at!);
      if (!element) {
        return false;
      }
      if (element.parent === null) {
        return true;
      }
      at = element.parent;
    }
    return false;
  }

  protected wrong(): string | undefined {
    const found = [
      ...atRest(this.h),
      ...(this.reports.length > 0 ? ["a report is still to come"] : []),
      ...this.storyLeft(),
      ...this.pageLeft(),
      ...this.lines.flatMap((line, n) => this.lineWrong(line, n)),
    ];
    return found.length > 0 ? `${found.join("\n")}\n${this.log.join("\n")}` : undefined;
  }

  protected storyLeft(): string[] {
    return this.current() === LINES - 1 && coordinator(this.h)._finishedExecution ? [] : [`the story stands on line ${this.current()}`];
  }

  protected readonly leavers: readonly string[] = ["actor", "badge", "plate", "lamp", "moon", "flag", "bare", "home", "settings"];

  protected stays(_id: string, _words: string): boolean {
    return false;
  }

  protected pageLeft(): string[] {
    const wrong: string[] = [];
    for (const [id, { name, state, words, waiting }] of this.page) {
      if (!this.attached(id)) {
        continue;
      }
      const first = name.split(" ")[0]!;
      if (this.leavers.includes(first) && !ids(this.h, first).includes(id)) {
        wrong.push(`the old ${first} is left on the page`);
      }
      const line = numberOf(words);
      if (line !== undefined && line !== LINES - 1 && !this.stays(id, words)) {
        wrong.push(`the words of line ${line} are left on the page`);
      }
      if (state !== null) {
        wrong.push(`${name} is still ${state}`);
      }
      if (waiting && textOf(waiting)) {
        wrong.push(`the words of ${name} still wait`);
      }
    }
    return wrong;
  }

  protected lineWrong({ starts, wholes, sounds, disturbed, left }: Line, n: number): string[] {
    if (starts.length > 1) {
      return [`line ${n} started ${starts.length} times: ${starts}`];
    }
    if (left) {
      return [];
    }
    if (starts.length + wholes === 0) {
      return [`line ${n} never started`];
    }
    if (sounds.length > 1) {
      return [`line ${n} sounded ${sounds.length} times`];
    }
    if (!disturbed && starts.length === 1 && sounds.length === 1 && Math.abs(starts[0]! - sounds[0]!) > 1) {
      return [`line ${n} types at ${starts[0]} and sounds at ${sounds[0]}`];
    }
    return [];
  }
}
