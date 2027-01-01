import { LINES, SwapOrder } from "./swapOrders";
import { fades, fadesIn, ids } from "./swapStage";

export const RETURN_EVENTS = [
  "a line",
  "a character came back",
  "a branch came back",
  "an item came back",
  "a layout came back",
  "a return that waited for something else",
  "a second return before the first had ended",
  "a report about what was taken over",
  "a click",
  "a click during a return",
  "a line left during a return",
  "a pause",
  "a late report",
  "a report given twice",
  "a report for a line already left",
  "a refused report",
] as const;

export type ReturnEvent = (typeof RETURN_EVENTS)[number];

const KINDS: ((n: number) => string[])[] = [
  (n) => [`MIA: [[show portrait MIA]] W${n}w one.`],
  (n) => [`MIA: [[show portrait MIA]] <speed=0>W${n}w one. >>`],
  (n) => [`SAM: [[show portrait SAM]] W${n}w the other.`],
  (n) => [`SAM: [[show portrait SAM]] <speed=0>W${n}w the other. >>`],
  (n) => [`& shown = not shown`, `W${n}w the branch turns.`],
  (n) => [`& shown = not shown`, `<speed=0>W${n}w the branch turns. >>`],
  (n) => [`& shown = not shown`, `MIA: [[show portrait MIA]] W${n}w both turn.`],
  (n) => [`& shown = not shown`, `& place = "outside"`, `<speed=0>W${n}w the branch and the place. >>`],
  (n) => [`& shown = not shown`, `& place = "inside"`, `<speed=0>W${n}w the branch and the place. >>`],
  (n) => [`& place = "outside"`, `<speed=0>W${n}w out they go. >>`],
  (n) => [`& place = "inside"`, `W${n}w back in.`],
  (n) => [`& items = {1, 2}`, `<speed=0>W${n}w two things. >>`],
  (n) => [`& items = {2}`, `<speed=0>W${n}w one thing. >>`],
  (n) => [`& items = {1, 3}`, `W${n}w other things.`],
  (n) => [`& items = {}`, `<speed=0>W${n}w nothing. >>`],
  (n) => [`[[close tile]]`, `[[open tile]]`, `W${n}w the tile turns round.`],
  (n) => [`[[open tile]]`, `[[close tile]]`, `<speed=0>W${n}w the tile goes. >>`],
  (n) => [`[[close tile wait]]`, `[[open tile]]`, `W${n}w the tile comes after it went.`],
  (n) => [`[[open menu to settings]]`, `<speed=0>W${n}w the page turns. >>`],
  (n) => [`[[open menu to home]]`, `SAM: [[show portrait SAM]] W${n}w the page turns back.`],
];

const SOURCE = (lines: readonly string[]) => `override config.ui {
  layouts_initial = { "main", "menu", "home", "tile" }
}

define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

define image.MIA {
  src = "https://example.com/mia.png"
}

define image.SAM {
  src = "https://example.com/sam.png"
}

store shown = false
store place = "inside"
store items = {1, 2}

${fadesIn("override style.main", "said", "told", "badge", "plate", "lamp", "moon", "flag", "bare", "item", "piece")}
${fadesIn("override style.stage", "actor", "player")}
${fades("home", "settings", "tile")}

replace layout stage {
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
  troupe {
    cast #swap=wait {
      template.player {
        portrait #clear { image }
      }
    }
  }
}

replace layout main {
  box {
    said #kind=dialogue #clear { text }
    told #kind=action #clear { text }
  }
  spot {
    if shown then
      badge { text "Badge" }
    else
      plate { text "Plate" }
    end
  }
  held #swap=wait {
    match place do
      case "inside"
        lamp { text "Lamp" }
      case "outside"
        moon { text "Moon" }
    end
    if shown then
      flag { text "Flag" }
    else
      bare { text "Bare" }
    end
  }
  row {
    for n in items do
      item { text "{n}" }
    end
  }
  shelf #swap=wait {
    for n in items do
      piece { text "{n}" }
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

layout tile {
  text "Card"
}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

const CAME: Record<string, ReturnEvent> = {
  actor: "a character came back",
  player: "a character came back",
  badge: "a branch came back",
  plate: "a branch came back",
  lamp: "a branch came back",
  moon: "a branch came back",
  flag: "a branch came back",
  bare: "a branch came back",
  item: "an item came back",
  piece: "an item came back",
  home: "a layout came back",
  settings: "a layout came back",
  tile: "a layout came back",
};

const ALONE = ["badge", "plate", "lamp", "moon", "flag", "bare", "home", "settings", "tile"];

export class ReturnOrder extends SwapOrder<ReturnEvent> {
  protected override readonly leavers = Object.keys(CAME);

  protected readonly left = new Set<string>();

  protected readonly takenOver = new Set<string>();

  protected readonly arriving = new Map<string, string>();

  protected readonly unended = new Set<string>();

  protected readonly problems = new Set<string>();

  protected readonly stage = { shown: false, place: "inside", items: 2, card: true, menu: "home" };

  protected override script(): string[] {
    const script = Array.from({ length: LINES }, (_, n) =>
      n < LINES - 1 ? this.pick(KINDS)(n) : [`SAM: [[show portrait SAM]] W${n}w the end.`],
    ).flat();
    const { stage } = this;
    for (const row of script) {
      const list = /items = \{(.*)\}/.exec(row);
      if (row.includes("= not shown")) {
        stage.shown = !stage.shown;
      } else if (row.includes("place =")) {
        stage.place = row.includes("outside") ? "outside" : "inside";
      } else if (list) {
        stage.items = list[1] ? list[1].split(",").length : 0;
      } else if (row.startsWith("[[") && row.includes("tile")) {
        stage.card = row.includes("open tile");
      } else if (row.includes("open menu")) {
        stage.menu = row.includes("settings") ? "settings" : "home";
      }
    }
    return script;
  }

  protected override source(script: readonly string[]): string {
    return SOURCE(script);
  }

  protected nameOf(id: string): string {
    return this.page.get(id)?.name.split(/[ .]/).find((name) => name in CAME) ?? "";
  }

  protected claimed(): Map<{ id: string }, unknown> {
    return (this.h.game.module.ui as any).parts.timeline._returns._continued;
  }

  protected override take(message: any, fires: number): void {
    if (message?.method === "ui/presence") {
      for (const { element, presence, continues } of message.params.effects) {
        if (presence === "hide") {
          this.left.add(element);
          this.arriving.delete(element);
        } else if (continues && this.page.has(continues)) {
          this.cameBack(element, continues);
        }
      }
    }
    if (message?.method === "ui/destroy" && this.arriving.has(message.params.element)) {
      this.arriving.delete(message.params.element);
    }
    super.take(message, fires);
  }

  protected cameBack(element: string, old: string): void {
    const name = this.nameOf(old);
    this.tell(`${element} continues ${old}`);
    this.note(CAME[name]!);
    if (!this.left.has(old)) {
      this.problems.add(`${element} continues ${old}, which was not leaving`);
    }
    if (this.takenOver.has(old)) {
      this.problems.add(`${old} is continued twice`);
    }
    if (name !== this.nameOf(element)) {
      this.problems.add(`${element} continues ${old}, which is something else`);
    }
    if (this.unended.has(old)) {
      this.note("a second return before the first had ended");
    }
    this.left.delete(old);
    this.takenOver.add(old);
    this.arriving.set(element, name);
    this.unended.add(element);
  }

  protected override async hear(): Promise<void> {
    await super.hear();
    if ([...this.claimed().keys()].some(({ id }) => this.page.get(id)?.state === "waiting")) {
      this.note("a return that waited for something else");
    }
    for (const old of this.takenOver) {
      if (this.page.has(old)) {
        this.problems.add(`${old} was taken over and is still on the page`);
      }
    }
    for (const name of ALONE) {
      const there = [...this.page].filter(([id, { state }]) => this.nameOf(id) === name && state === null && this.attached(id));
      if (there.length > 1) {
        this.problems.add(`at ${this.now} ${name} is on the page ${there.length} times`);
      }
    }
  }

  protected override async answer(report: any): Promise<void> {
    const { request } = report;
    if (request.method === "ui/presence") {
      const elements: string[] = request.params.effects.map((effect: any) => effect.element);
      if (elements.some((id) => this.takenOver.has(id))) {
        this.note("a report about what was taken over");
      }
      elements.forEach((id) => {
        this.arriving.delete(id);
        this.unended.delete(id);
      });
    }
    await super.answer(report);
  }

  protected override async click(line: number, finished: boolean): Promise<void> {
    if (this.arriving.size > 0) {
      this.note("a click during a return");
    }
    await super.click(line, finished);
  }

  protected override async leave(line: number): Promise<void> {
    if (this.arriving.size > 0) {
      this.note("a line left during a return");
    }
    await super.leave(line);
  }

  protected override pageLeft(): string[] {
    const { shown, place, items, card, menu } = this.stage;
    const expected: Record<string, number> = {
      actor: 1,
      player: 1,
      badge: Number(shown),
      plate: Number(!shown),
      flag: Number(shown),
      bare: Number(!shown),
      lamp: Number(place === "inside"),
      moon: Number(place === "outside"),
      item: items,
      piece: items,
      tile: Number(card),
      home: Number(menu === "home"),
      settings: Number(menu === "settings"),
    };
    const counted = Object.entries(expected).flatMap(([name, count]) => {
      const found = ids(this.h, name).filter((id) => this.attached(id)).length;
      return found === count ? [] : [`${name} is on the page ${found} times and not ${count}`];
    });
    return [...super.pageLeft(), ...this.problems, ...counted, ...(this.claimed().size > 0 ? ["a return is still kept"] : [])];
  }
}
