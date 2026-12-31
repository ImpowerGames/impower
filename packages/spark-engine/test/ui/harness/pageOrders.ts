import { collectNodes } from "../../../src/game/modules/ui/reactive/reactiveRegions";
import { LINES, SwapOrder, type SwapEvent } from "./swapOrders";
import { fadesIn } from "./swapStage";

export const PAGE_EVENTS = [
  "a line",
  "a page turned",
  "a page that waits",
  "an entry joined",
  "a click",
  "a click while a page waited",
  "a line left while a page waited",
  "a second turn before the first had ended",
  "a pause",
  "a pause while a page waited",
  "a late report",
  "a report given twice",
  "a report for a line already left",
  "a refused report",
] as const;

export type PageEvent = (typeof PAGE_EVENTS)[number];

const RENAMED: Partial<Record<SwapEvent, PageEvent>> = {
  "a click while a group waited": "a click while a page waited",
  "a line left while a group waited": "a line left while a page waited",
  "a pause while a group waited": "a pause while a page waited",
};

const KINDS: ((n: number) => string[])[] = [
  (n) => [`MIA [receive]: W${n}w one`],
  (n) => [`MIA [receive]: W${n}w two >`],
  (n) => [`MIA [receive]: <speed=0>W${n}w at once`],
  (n) => [`SAM [receive]: [[show portrait SAM]] W${n}w with a picture >`],
  (n) => [`SAM [send]: W${n}w reply`],
  (n) => [`SAM [send]: W${n}w reply >`],
  (n) => [`MIA [receive]: [[clear phone]] W${n}w on a new page`],
  (n) => [`[[clear phone]]`, `MIA [receive]: W${n}w after a clear >`],
  (n) => [`MIA [aside]: W${n}w beside`],
  (n) => [`MIA [aside]: W${n}w beside >`],
  (n) => [`& mode = "wait"`, `MIA [note]: W${n}w the live one waits >`],
  (n) => [`& mode = nil`, `MIA [note]: W${n}w the live one does not >`],
  (n) => [`W${n}w they look up.`],
  (n) => [`& open = true`, `SAM [side]: W${n}w inside a group >`],
  (n) => [`& open = not open`, `MIA [aside]: W${n}w and the group turns >`],
];

const SOURCE = (lines: readonly string[]) => `override config.ui {
  layouts_initial = { }
}

define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

define image.SAM {
  src = "https://example.com/sam.png"
}

store mode = nil
store open = false

${fadesIn("define style.phone", "actor", "narrated", "draft")}
override style.phone {
  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
}

layout phone {
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
  content.narrated #kind=action #clear { text }
  stream.thread #advance=auto #pause=0.2s #replace=run #swap=wait {
    template.bubble.incoming #kind=dialogue #variant=receive { text }
    template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
  }
  stream.log #advance=auto #pause=0.2s #replace=run #carry=1 #stack=bottom {
    template.bubble.beside #kind=dialogue #variant=aside { text }
  }
  stream.live #advance=auto #pause=0.2s #replace=run #swap={mode} {
    template.bubble.noted #kind=dialogue #variant=note { text }
  }
  panel #swap=wait {
    if open then
      stream.side #advance=auto #pause=0.2s #replace=run #swap=wait {
        template.bubble.inner #kind=dialogue #variant=side { text }
      }
    else
      blank { text "-" }
    end
  }
  compose {
    content.draft #kind=dialogue #variant=send #clear { text }
  }
}

scene start
  [[open phone]]
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

const wordsOf = (entry: any): string => (entry.text["dialogue"] ?? []).map((event: any) => event.text ?? "").join("");

export class PageOrder extends SwapOrder<PageEvent> {
  protected override readonly leavers = ["actor"];

  protected turned = 0;

  protected override note(event: PageEvent | SwapEvent): void {
    super.note(RENAMED[event as SwapEvent] ?? event);
  }

  protected override script(): string[] {
    return Array.from({ length: LINES }, (_, n) => (n < LINES - 1 ? this.pick(KINDS)(n) : [`W${n}w the end.`])).flat();
  }

  protected override source(script: readonly string[]): string {
    return SOURCE(script);
  }

  protected mounts(): any[] {
    return [...(this.h.game.module.ui as any).streams._mounted.values()].flat();
  }

  protected override get waits(): boolean {
    const beat = (this.h.game.module.ui as any).parts.motions.beat;
    return Boolean(beat?.swapping && !beat.leavePlayed);
  }

  protected override get turning(): boolean {
    return (this.h.game.module.ui as any).parts.timeline._retiring.size > 0;
  }

  protected override async hear(): Promise<void> {
    await super.hear();
    if (this.waits) {
      this.note("a page that waits");
    }
    if (this.cleared() > this.turned) {
      this.note("a page turned");
      this.turned = this.cleared();
    }
    if (this.streams().some(({ joined }) => joined)) {
      this.note("an entry joined");
    }
  }

  protected streams(): any[] {
    const { streams } = this.h.game.module.ui as any;
    return this.mounts().flatMap(({ key }) => streams._parts.recorder.stream(key) ?? []);
  }

  protected cleared(): number {
    return this.streams().reduce((total, { cleared = 0 }) => total + cleared, 0);
  }

  protected roots(): Map<string, string> {
    const { streams } = this.h.game.module.ui as any;
    return new Map(
      this.mounts().flatMap((mount) => {
        const entries = streams._parts.recorder.stream(mount.key)?.entries ?? [];
        return mount.entries.flatMap((view: any, at: number) =>
          collectNodes(view.group).map((root: any): [string, string] => [root.id, entries[at] ? wordsOf(entries[at]) : ""]),
        );
      }),
    );
  }

  protected override stays(id: string, words: string): boolean {
    return this.roots().get(id) === words;
  }

  protected override pageLeft(): string[] {
    const wrong = super.pageLeft();
    const roots = this.roots();
    for (const [id, words] of roots) {
      const element = this.page.get(id);
      if (!element || !this.attached(id)) {
        wrong.push(`the entry "${words}" is not on the page`);
      } else if (element.words !== words) {
        wrong.push(`the entry "${words}" shows "${element.words}"`);
      } else if (element.hidden) {
        wrong.push(`the entry "${words}" is hidden`);
      }
    }
    for (const [id, { name }] of this.page) {
      if (name.includes("bubble") && this.attached(id) && !roots.has(id)) {
        wrong.push(`the old entry ${id} is left on the page`);
      }
    }
    const { streams } = this.h.game.module.ui as any;
    for (const mount of this.mounts()) {
      const { entries = [] } = streams._parts.recorder.stream(mount.key) ?? {};
      if (mount.awaitingLeave || entries.length !== mount.entries.length) {
        wrong.push(`${mount.key} shows ${mount.entries.length} of its ${entries.length} entries`);
      }
    }
    return wrong;
  }
}
