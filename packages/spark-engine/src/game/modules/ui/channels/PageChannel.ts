import type { Ending as StoryEnding } from "@impower/sparkdown/src/vm";
import { endingStatusText } from "../../../core/utils/endingStatusText";
import type { Element } from "../classes/helpers/Element";
import { ObserveElementMessage } from "../classes/messages/ObserveElementMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { BeatMotions } from "../compose/BeatMotions";
import type { UIState, UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import { PAGE_ENTRY_KINDS, PAGE_SCROLLER, type PageEntry, type PageRecord, type PageState } from "../types/PageState";
import type { Presented } from "../types/Presented";
import type { LineClock } from "../utils/lineClock";
import type { TextChannel } from "./TextChannel";

export const PAGE_COLUMN = "textstreamcolumn";

type PresentedPage = Omit<Presented, "complete"> & { instant: boolean };

export interface PagePort {
  simulating(): boolean;
  storyEnded(): boolean;
  storyLag(): number;
  createElement(parent: Element, state: ElementState): Element;
  updateElement(element: Element, state: ElementState): void;
  destroyElement(element: Element): void;
  markHandler(element: Element): void;
}

export class PageChannel {
  protected _column?: Element;

  protected _elements: Element[] = [];

  protected _rendered: string[] = [];

  protected _options: Element[] = [];

  protected _choose?: (index: number) => void;

  protected _loaded = false;

  protected _resumed = false;

  protected _presented?: PresentedPage;

  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _tree: Pick<ElementTree, "findElements" | "listen">,
    protected readonly _motions: Pick<BeatMotions, "resumeTime">,
    protected readonly _composer: Pick<BeatComposer, "enqueue">,
    protected readonly _text: Pick<TextChannel, "writeElements">,
    protected readonly _port: PagePort,
  ) {}

  protected get _state(): UIState {
    return this._store.state;
  }

  get state(): PageState {
    return (this._state.page ??= { entries: [], current: 0 });
  }

  get entries(): readonly PageEntry[] {
    const page = this._state.page;
    return this.withEnding(page?.entries ?? []);
  }

  protected withEnding(entries: readonly PageEntry[]): PageEntry[] {
    const ending = this._state.page?.ending;
    return ending ? [...entries, { kind: "ending", ending }] : [...entries];
  }

  loaded(): void {
    this._loaded = true;
    const page = this._state.page;
    if (!page) {
      return;
    }
    const known = (entry: PageEntry) =>
      (PAGE_ENTRY_KINDS as readonly string[]).includes(entry.kind);
    page.current = page.entries.slice(0, page.current).filter(known).length;
    page.entries = page.entries.filter(known);
    if (page.absorbed) {
      page.absorbed = page.absorbed.filter(known);
    }
  }

  shown(key: string): void {
    const page = this.state;
    const resumed =
      this._resumed &&
      page.key === key &&
      page.beat === page.shown;
    this._resumed = false;
    page.shown = (page.shown ?? 0) + 1;
    if (resumed) {
      page.beat = page.shown;
    }
  }

  holds(): boolean {
    const page = this.state;
    return page.beat !== undefined && page.beat === page.shown;
  }

  started(): void {
    this._resumed = this._loaded;
    this._loaded = false;
  }

  record(
    key: string,
    repeat: boolean,
    build: (before: readonly PageEntry[]) => PageRecord,
  ): void {
    const page = this.state;
    page.beat = page.shown;
    this._loaded = false;
    this._resumed = false;
    this._presented = undefined;
    const before = repeat
      ? [...page.entries.slice(0, page.current), ...(page.absorbed ?? [])]
      : page.entries;
    const { keep, entries } = build(before);
    const absorbed = before.slice(keep);
    page.entries = [...before.slice(0, keep), ...entries];
    page.current = keep;
    page.key = key;
    delete page.ending;
    if (absorbed.length > 0) {
      page.absorbed = absorbed;
    } else {
      delete page.absorbed;
    }
  }

  choose(index: number): void {
    const page = this._state.page;
    if (!page) {
      return;
    }
    const at = page.entries.findIndex(
      (entry, i) => i >= page.current && entry.kind === "options",
    );
    const option = at >= 0 ? page.entries[at]!.options?.[index] : undefined;
    if (!option) {
      return;
    }
    page.entries[at] = {
      ...page.entries[at],
      kind: "chosen",
      text: option.map(({ after, over, wordsAfter, afterWait, start_after, ...event }) => event),
    };
    delete page.entries[at]!.options;
    this.show(true);
  }

  end(ending: StoryEnding | null): void {
    if (ending) {
      this.state.ending = ending;
    } else if (this._state.page?.ending) {
      delete this._state.page.ending;
    } else {
      return;
    }
    this.sync(this._presented);
  }

  onChoose(choose: (index: number) => void): void {
    this._choose = choose;
  }

  focus(index: number | null): void {
    if (this._port.simulating()) {
      return;
    }
    this._options.forEach((button, i) => {
      this._port.updateElement(button, {
        attributes: { "data-focused": i === index ? "" : null },
      });
    });
  }

  forget(): void {
    this._column = undefined;
    this._elements = [];
    this._rendered = [];
    this._options = [];
  }

  show(instant: boolean, time?: number): void {
    this._presented = { instant, time, lag: this._port.storyLag() };
    this.sync(this._presented, undefined, true);
  }

  mounted(): void {
    this.sync(this._presented);
  }

  retime(from: number, clock: LineClock): void {
    if (this._presented?.time === from) {
      this._presented.time = clock.line;
      this._presented.clock = clock;
      this._presented.lag = this._port.storyLag();
    }
  }

  restore(): void {
    this._presented = { instant: true };
    this.sync(this._presented, 0);
  }

  protected scroller(column: Element): Element | null {
    for (let el = column.parent; el; el = el.parent) {
      if (el.name.split(" ").includes(PAGE_SCROLLER)) {
        return el;
      }
    }
    return column.parent;
  }

  protected sync(
    presented?: PresentedPage,
    rewriteFrom?: number,
    fresh = false,
  ): void {
    if (this._port.simulating()) {
      return;
    }
    const instant = presented?.instant ?? true;
    const time = presented && this._motions.resumeTime(presented, fresh);
    const column = this._tree.findElements(PAGE_COLUMN)[0];
    if (!column) {
      this.forget();
      return;
    }
    if (column !== this._column) {
      this.forget();
      this._column = column;
      const scroller = this.scroller(column);
      if (scroller) {
        this._port.updateElement(scroller, {
          attributes: { "data-follow": "end" },
        });
      }
    }
    const page = this._state.page;
    const current = page?.current ?? 0;
    const entries = this.withEnding(
      (page?.entries ?? []).slice(0, presented ? undefined : current),
    );
    const signatures = entries.map((entry) => JSON.stringify(entry));
    let kept = 0;
    while (
      kept < entries.length &&
      kept < this._rendered.length &&
      this._rendered[kept] === signatures[kept]
    ) {
      kept += 1;
    }
    for (let i = this._elements.length - 1; i >= kept; i -= 1) {
      this._port.destroyElement(this._elements[i]!);
    }
    this._elements.length = kept;
    this._rendered.length = kept;
    if (instant) {
      for (let i = rewriteFrom ?? current; i < kept; i += 1) {
        this.writeEntry(this._elements[i]!, entries[i]!, true);
      }
    }
    for (let i = kept; i < entries.length; i += 1) {
      const entry = entries[i]!;
      const typed = !instant && i >= current;
      this._elements.push(this.build(column, entry, i >= current, typed, time, presented?.clock));
      this._rendered.push(signatures[i]!);
    }
  }

  protected build(
    column: Element,
    entry: PageEntry,
    current: boolean,
    typed: boolean,
    time?: number,
    clock?: LineClock,
  ): Element {
    if (entry.kind === "rule") {
      return this._port.createElement(column, { type: "hr", name: "textstreamrule" });
    }
    if (entry.kind === "ending") {
      const ending = entry.ending ?? "out";
      return this._port.createElement(column, {
        name:
          ending === "error"
            ? "textstreamend alert"
            : "textstreamend muted",
        attributes: { role: "status" },
        content: { text: endingStatusText(ending) },
      });
    }
    if (entry.kind === "options") {
      const group = this._port.createElement(column, {
        name: "textstreamoptions",
        attributes: { role: "group", "aria-label": "Choices" },
      });
      const buttons = (entry.options ?? []).map((option, index) => {
        const button = this._port.createElement(group, {
          type: "button",
          name: "textstreamoption",
          attributes: { type: "button", ...(current ? {} : { disabled: "" }) },
        });
        this._port.createElement(button, { name: "text accent" });
        void this._text.writeElements(button.id, [button], option, !typed, time, 0, false, false, clock);
        if (current) {
          this._port.markHandler(button);
          this._composer.enqueue(
            ObserveElementMessage.type.notification({
              element: button.id,
              event: "click",
              stopPropagation: true,
              once: false,
            }),
          );
          this._tree.listen("click", button.id, () => {
            if (!this._port.storyEnded()) {
              this._choose?.(index);
            }
          });
        }
        return button;
      });
      if (current) {
        this._options = buttons;
      }
      return group;
    }
    const names: Record<string, string> = {
      action: "textstreamaction",
      dialogue: "textstreamdialogue",
      heading: "textstreamheading muted",
      chosen: "textstreamchosen muted",
    };
    const el = this._port.createElement(column, { name: names[entry.kind] });
    if (entry.name) {
      this._port.createElement(el, {
        type: "span",
        name: "textstreamname accent",
        content: { text: entry.name },
      });
    }
    this._port.createElement(el, { name: "text" });
    this.writeEntry(el, entry, !typed, time, clock);
    return el;
  }

  protected writeEntry(
    el: Element,
    entry: PageEntry,
    instant: boolean,
    time?: number,
    clock?: LineClock,
  ): void {
    if (entry.kind === "options") {
      const buttons = el.children.filter((child) =>
        child.name.split(" ").includes("textstreamoption"),
      );
      buttons.forEach((button, index) => {
        const option = entry.options?.[index];
        if (option) {
          void this._text.writeElements(button.id, [button], option, instant, time, 0, false, false, clock);
        }
      });
      return;
    }
    if (!entry.text) {
      return;
    }
    void this._text.writeElements(
      el.id,
      [el],
      entry.text,
      instant,
      time,
      instant ? 0 : (entry.shown ?? 0),
      false,
      false,
      clock,
    );
  }
}
