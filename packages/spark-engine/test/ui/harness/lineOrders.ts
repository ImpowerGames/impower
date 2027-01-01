import { PageOrder, type PageEvent } from "./pageOrders";
import { coordinator, press } from "./reactiveDrivers";
import { LINES, type SwapEvent } from "./swapOrders";
import { fades, fadesIn, ids } from "./swapStage";

export const LINE_EVENTS = [
  "a line",
  "a line with no words",
  "a line with no words while an earlier one still moves",
  "a line that waits",
  "a wait that held",
  "a click",
  "a click while a line waits",
  "a skip while a line waits",
  "a pause",
  "a pause while a line waits",
  "a page turned",
  "a late report",
  "a report given twice",
  "a report for a line already left",
  "a refused report",
] as const;

export type LineEvent = (typeof LINE_EVENTS)[number];

const KINDS: ((n: number) => string[])[] = [
  (n) => [`W${n}w they walk on.`],
  (n) => [`W${n}w they walk on. >>`],
  (n) => [`MIA [receive]: W${n}w one >`],
  (n) => [`[[open menu to settings]]`, `W${n}w the page turns.`],
  (n) => [`[[open menu to home]]`, `MIA [receive]: W${n}w the page turns back.`],
  (n) => [`[[open menu to home wait]]`, `W${n}w once it has turned.`],
  (n) => [`[[open menu to settings wait]]`, `MIA [receive]: W${n}w once it has turned >`],
  (n) => [`[[close menu]]`, `W${n}w it goes. >>`],
  (n) => [`[[close menu wait]] W${n}w after it went.`],
  (n) => [`[[open tile wait]] MIA [receive]: W${n}w after it came.`],
  (n) => [`W${n}w while it comes. [[open tile wait]]`],
  (n) => [`W${n}w while it goes. [[close tile wait]] >>`],
  (n) => [`[[open tile]]`, `[[open menu to home]]`, `W${n}w beside them.`],
  (n) => [`[[open tile]]`, `[[close tile]]`, `[[open tile wait]]`, `W${n}w the last one stays.`],
  (n) => [`[[close tile wait]]`, `[[clear phone]]`, `MIA [receive]: W${n}w on a new page >`],
  (n) => [`[[clear phone]]`, `MIA [receive]: W${n}w on a new page.`],
  (n) => [`[[clear phone]]`, `W${n}w beside an empty one.`],
  (n) => [`[[close menu]]`, `[[clear phone]]`, `MIA [receive]: W${n}w both.`],
  (n) => [`[[open menu to settings]]`, `((play sound beep))`, `W${n}w after a sound.`],
  (n) => [`[[open tile]]`, `[[show portrait SAM]]`, `W${n}w after a picture.`],
];

const SOURCE = (lines: readonly string[]) => `override config.ui {
  layouts_initial = { }
}

define audio.beep {
  src = "https://example.com/beep.wav"
}

define character.MIA {
  name = "MIA"
}

define image.SAM {
  src = "https://example.com/sam.png"
}

${fadesIn("define style.phone", "actor", "narrated", "bubble")}
${fades("menu", "home", "settings", "tile")}

layout phone {
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
  content.narrated #kind=action #clear { text }
  stream.thread #advance=auto #pause=0.2s #replace=run #swap=wait {
    template.bubble.incoming #kind=dialogue #variant=receive { text }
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

layout tile {
  text "Card"
}

scene start
  [[open phone]]
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

interface Standing {
  line: any;
  instructions: any;
  created: Set<string>;
  until: Set<string>;
  cut: boolean;
}

const hasWords = ({ instructions }: Standing): boolean => Object.keys(instructions?.text ?? {}).length > 0;

const waits = ({ instructions }: Standing): boolean => (instructions?.layout ?? []).some((event: any) => event.wait);

const idsIn = (request: any): string[] => (request.params.effects ?? []).map((effect: any) => effect.element);

export class LineOrder extends PageOrder {
  protected override readonly leavers = ["actor", "menu", "home", "settings", "tile"];

  protected standing?: Standing;

  protected readonly open_ = new Map<string, string | undefined>();

  protected readonly early: string[] = [];

  constructor(seed: number, tellEvent: (event: LineEvent) => void) {
    super(seed, tellEvent as (event: PageEvent | SwapEvent) => void);
  }

  protected noteLine(event: LineEvent): void {
    this.tellEvent(event as never);
  }

  protected override script(): string[] {
    const script = Array.from({ length: LINES }, (_, n) => (n < LINES - 1 ? this.pick(KINDS)(n) : [`W${n}w the end.`])).flat();
    for (const [, control, name, to] of script.join("\n").matchAll(/\[\[(open|close) (\w+)(?: to (\w+))?/g)) {
      if (control === "open") {
        this.open_.set(name!, to);
      } else {
        this.open_.delete(name!);
      }
    }
    return script;
  }

  protected override source(script: readonly string[]): string {
    return SOURCE(script);
  }

  protected get holds(): boolean {
    return Boolean(this.standing && waits(this.standing) && !this.standing.cut && !coordinator(this.h)?._finishedExecution);
  }

  protected override take(message: any, fires: number): void {
    this.look();
    const known = this.reports.length;
    super.take(message, fires);
    if (message?.method === "ui/create") {
      this.standing?.created.add(message.params.element);
    }
    const report = this.reports.at(-1);
    const [text] = message?.method === "ui/start-words" ? message.params.texts : [];
    if (this.reports.length > known && report && text?.until && text.elements.length === 0) {
      report.at = this.now + this.pick([5, 60]);
    }
    if (text?.until && this.standing) {
      text.until.forEach((id: string) => this.standing!.until.add(id));
    }
  }

  protected override reply(report: any, again = false): void {
    const { request, fires } = report;
    const [text] = request.method === "ui/start-words" ? request.params.texts : [];
    if (!text?.until || text.elements.length > 0) {
      super.reply(report, again);
      return;
    }
    report.motion ??= Math.max(fires, ...this.moving(new Set(text.until)).map(({ at }) => at));
    if (report.motion > this.now) {
      this.noteLine("a wait that held");
    }
    this.tell(`a wait ends at ${report.motion}`);
    this.h.game.connection.receive({
      jsonrpc: "2.0",
      id: request.id,
      method: request.method,
      result: { line: fires, motion: report.motion, own: {} },
    } as never);
  }

  protected moving(elements: ReadonlySet<string>) {
    return this.reports.filter(({ request }) => request.method === "ui/presence" && idsIn(request).some((id) => elements.has(id)));
  }

  protected look(): void {
    const line = coordinator(this.h);
    if (!line || line === this.standing?.line) {
      return;
    }
    if (this.standing) {
      this.leaves(this.standing);
    }
    this.standing = { line, instructions: line._instructions, created: new Set(), until: new Set(), cut: false };
    if (!hasWords(this.standing)) {
      this.noteLine("a line with no words");
      if (this.reports.some(({ request }) => request.method === "ui/presence")) {
        this.noteLine("a line with no words while an earlier one still moves");
      }
    }
    if (waits(this.standing)) {
      this.noteLine("a line that waits");
    }
  }

  protected leaves(standing: Standing): void {
    const { instructions, created, until, cut } = standing;
    if (cut || !waits(standing)) {
      return;
    }
    const waiting = [...(this.h.game.module.ui as any).parts.swaps._waiting.keys()].filter(({ id }: any) => created.has(id));
    if (waiting.length > 0 || this.moving(until).some(({ at }) => at > this.now)) {
      this.early.push(`${JSON.stringify(instructions.layout)} was left at ${this.now} while it still moved`);
    }
  }

  protected override async step(ms: number): Promise<void> {
    if (this.holds && this.current() === undefined) {
      const chance = this.random();
      if (chance < 0.05) {
        await this.clickHeld();
      } else if (chance < 0.08) {
        this.noteLine("a skip while a line waits");
        this.tell("a line that waits is left");
        this.standing!.cut = true;
        this.h.game.clickedToContinue();
        await this.hear();
      }
    }
    await super.step(ms);
  }

  protected async clickHeld(): Promise<void> {
    this.noteLine("a click while a line waits");
    this.tell("click on a line that waits");
    const { line } = this.standing!;
    this.standing!.cut = true;
    await press(this.h, 20);
    const next = coordinator(this.h);
    if (next !== line && next?._finishedExecution && Object.keys(next._instructions?.text ?? {}).length > 0) {
      this.early.push(`a click at ${this.now} finished the line after the one it was for`);
    }
    await this.hear();
  }

  protected override async click(line: number, finished: boolean): Promise<void> {
    if (this.holds) {
      this.noteLine("a click while a line waits");
      this.standing!.cut = true;
    }
    await super.click(line, finished);
  }

  protected override async leave(line: number): Promise<void> {
    this.standing!.cut = true;
    await super.leave(line);
  }

  protected override async answer(report: any): Promise<void> {
    const refused = this.answered.length;
    const { standing } = this;
    await super.answer(report);
    if (this.answered.length === refused && standing) {
      standing.cut = true;
    }
  }

  protected override async pause(): Promise<void> {
    if (this.holds) {
      this.noteLine("a pause while a line waits");
    }
    await super.pause();
  }

  protected override async hear(): Promise<void> {
    this.look();
    await super.hear();
    this.look();
  }

  protected override pageLeft(): string[] {
    const wrong = [...super.pageLeft(), ...this.early];
    for (const name of ["menu", "tile"]) {
      const found = ids(this.h, name).length;
      if (found !== (this.open_.has(name) ? 1 : 0)) {
        wrong.push(`${name} is on the page ${found} times`);
      }
    }
    for (const name of ["home", "settings"]) {
      const found = ids(this.h, name).length;
      if (found !== (this.open_.get("menu") === name ? 1 : 0)) {
        wrong.push(`${name} is on the page ${found} times`);
      }
    }
    return wrong;
  }
}
