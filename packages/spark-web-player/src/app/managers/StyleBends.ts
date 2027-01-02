import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { PresenceTurns } from "../../../../spark-dom/src/classes/PresencePlayer";
import { PresenceElementsMessage, type PresenceElementsParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import {
  StyleBendsMessage,
  type StyleBendsParams,
  type StylePictureChoice,
  type StylePictureWrite,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleBendsMessage";
import { StartWordsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StartWordsMessage";
import type { StyleBendReport } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleImageMessage";
import { WriteImageMessage, type WriteImageInstruction, type WriteImageParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { PRESENCE_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { readCssPictureName } from "../../../../sparkle-style-transformer/src/utils/transformers";
import { probed } from "../utils/probed";
import { closesStartingScreen } from "../utils/startingScreen";


type Effect = PresenceElementsParams["effects"][number];

type ImageWrite = Pick<WriteImageParams, "target" | "instructions" | "elements">;

export interface HiddenPage {
  cloneRoot(): HTMLElement;
  byId(id: string | null | undefined): HTMLElement | undefined;
  targets(target: string, elements?: readonly string[]): HTMLElement[];
}

export interface StyleBendsHost {
  overlay(): HTMLElement | undefined;
  element(id: string): HTMLElement | undefined;
  holder(id: string): HTMLElement | undefined;
  picture(holder: HTMLElement): string;
  sample(holder: HTMLElement): string;
  applying(): boolean;
  drawn(instructions: readonly WriteImageInstruction[]): boolean;
  discard(instructions: readonly WriteImageInstruction[]): void;
  write(target: string, instructions: WriteImageInstruction[], elements: string[]): Promise<void>;
  show(holder: HTMLElement): void;
  refit(): void;
  report(params: StyleBendReport): void;
}

interface Bend {
  id: number;
  choices: StylePictureChoice[];
}

interface Parked extends Bend {
  arrival: number;
}

interface Due extends Bend {
  bent: (moved: Promise<string[]>) => void;
}

const requestOf = (op: IMessage) => op as RequestMessage;

const pictureNamed = (view: Window, el: Element): string =>
  readCssPictureName(view.getComputedStyle(el).getPropertyValue("--image"));

const startNamed = (choice: StylePictureChoice, picture: string | undefined): StylePictureWrite | undefined =>
  picture === undefined ? undefined : choice.initial?.find((write) => write.picture === picture);

const writeOf = (choice: StylePictureChoice, picture: string, from: string | undefined): StylePictureWrite | undefined =>
  choice.writes.find((write) => write.picture === picture && write.from === from);

const standsOn = (choice: StylePictureChoice, picture: string, standing: string | undefined): boolean =>
  !choice.initial && standing === picture && choice.writes.some(({ from }) => from === standing);

const lineWriteOf = (choice: StylePictureChoice, picture: string, standing: string | undefined): StylePictureWrite | undefined =>
  standsOn(choice, picture, standing)
    ? undefined
    : ((standing === undefined ? undefined : writeOf(choice, picture, standing)) ?? writeOf(choice, picture, undefined));

const hiddenWithin = (el: Element | null, root: Element, view: Window): boolean => {
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (view.getComputedStyle(at).display === "none") {
      return true;
    }
    if (at === root) {
      break;
    }
  }
  return false;
};

export const carriesStyleBends = (ops: readonly IMessage[]): boolean =>
  ops.some((op) => {
    const request = requestOf(op);
    return StyleBendsMessage.type.isRequest(request) || (PresenceElementsMessage.type.isRequest(request) && request.params.bend !== undefined);
  });

export const keepsLayoutMotion = (ops: readonly IMessage[]): boolean =>
  ops.length > 0 &&
  ops.every((op) => {
    const request = requestOf(op);
    return (
      StyleBendsMessage.type.isRequest(request) ||
      PresenceElementsMessage.type.isRequest(request) ||
      StartWordsMessage.type.isRequest(request) ||
      (WriteImageMessage.type.isRequest(request) && request.params.bends === true)
    );
  });

export class StyleBends implements PresenceTurns {
  protected _due: Due[] = [];

  protected _parked = new Map<Element, Parked[]>();

  protected _initial = new Map<Element, string>();

  protected _shown = new Map<Element, string>();

  protected _chosen = new WeakSet<IMessage>();

  constructor(protected readonly _host: StyleBendsHost) {}

  choosing(holder: Element): boolean {
    const id = (holder as { __sdId?: string }).__sdId;
    return [...this._due, ...[...this._parked.values()].flat()].some(({ choices }) => choices.some(({ element }) => element === id));
  }

  async bend(params: StyleBendsParams): Promise<string[]> {
    const bent = this.expect({ id: params.bend, choices: params.choices });
    this.runNow();
    return bent;
  }

  async present({ effects, bend }: PresenceElementsParams, play: () => Promise<string[]>): Promise<string[]> {
    if (!bend) {
      return play();
    }
    const arriving = new Map<HTMLElement, Effect & { arrival: number }>();
    const now: StylePictureChoice[] = [];
    for (const choice of bend.choices) {
      const effect = this.effectAround(choice, effects);
      const element = effect && this._host.element(effect.element);
      if (!element || effect.arrival == null) {
        now.push(choice);
      } else {
        arriving.set(element, { ...effect, arrival: effect.arrival });
        this.park(element, { id: bend.bend, choices: [choice], arrival: effect.arrival });
      }
    }
    const bent = this.expect({ id: bend.bend, choices: now });
    const played = play();
    this.runNow();
    const [begun] = await Promise.all([played, bent]);
    for (const [element, { element: id, arrival }] of arriving) {
      if (!begun.includes(id)) {
        this.unpark(element, arrival).forEach((parked) => this.discard(parked));
      }
    }
    return begun;
  }

  run(): void {
    for (const { bent, ...bend } of this._due.splice(0)) {
      bent(this.play(bend));
    }
  }

  before(element: HTMLElement, arrival?: number): void {
    const bends = [...this._due, ...(arrival === undefined ? [] : this.parkedAt(element, arrival))];
    for (const [{ initial }, holder] of this.holdersIn(element, bends)) {
      if (initial) {
        this._initial.set(holder, this._host.picture(holder));
      }
    }
  }

  after(element: HTMLElement, arrival?: number): Promise<unknown> | undefined {
    if (arrival === undefined && element.getAttribute(PRESENCE_ATTRIBUTE) === "show") {
      for (const [, holder] of this.holdersIn(element, this._due)) {
        this._shown.set(holder, this._host.picture(holder));
      }
    }
    const parked = arrival === undefined ? [] : this.unpark(element, arrival);
    if (parked.length === 0) {
      return undefined;
    }
    const played = parked.map((bend) => this.play(bend));
    this._host.refit();
    parked.forEach((bend) => this.discard(bend));
    return Promise.all(played);
  }

  dispose(): void {
    this._due = [];
    this._parked.clear();
    this._initial.clear();
    this._shown.clear();
  }

  drawnAhead(page: HiddenPage | undefined, ops: readonly IMessage[]): { write: ImageWrite; later: boolean }[] {
    return this.probed(page, (root, view) => {
      const found: { write: ImageWrite; later: boolean }[] = [];
      const standing = this.standingBefore(page!, ops);
      const read = (choices: readonly StylePictureChoice[], starts: ReadonlyMap<string, string>, later: (choice: StylePictureChoice) => boolean) => {
        for (const choice of choices) {
          const twin = page!.byId(choice.element);
          if (!twin?.isConnected || hiddenWithin(twin.parentElement, root, view)) {
            continue;
          }
          const start = startNamed(choice, starts.get(choice.element));
          const picture = pictureNamed(view, twin);
          const write = choice.initial ? writeOf(choice, picture, start?.picture) : lineWriteOf(choice, picture, standing(choice.element, twin));
          for (const each of [start, write]) {
            if (each) {
              found.push({ write: { target: choice.target, elements: [choice.element], instructions: each.instructions }, later: later(choice) });
            }
          }
        }
      };
      const lines: StylePictureChoice[] = [];
      for (const op of ops) {
        const request = requestOf(op);
        if (StyleBendsMessage.type.isRequest(request)) {
          lines.push(...request.params.choices);
        } else if (PresenceElementsMessage.type.isRequest(request) && request.params.bend) {
          this.readPresence(page!, view, request.params, read);
        }
      }
      read(lines, new Map(), () => false);
      return found;
    });
  }

  chooseSettled(
    page: HiddenPage | undefined,
    settled: readonly IMessage[],
    settledHidden: ReadonlySet<string> = new Set(),
  ): RequestMessage<string, WriteImageParams>[] {
    if (settled.length === 0) {
      return [];
    }
    return this.probed(page, (root, view) => {
      const chosen: RequestMessage<string, WriteImageParams>[] = [];
      const seen = new Set<string>();
      for (const op of settled) {
        if (!WriteImageMessage.type.isRequest(requestOf(op))) {
          continue;
        }
        const write = op as RequestMessage<string, WriteImageParams>;
        const id = write.params.elements?.[0];
        const twin = id ? page!.byId(id) : undefined;
        if (!id || !twin || twin === root || !twin.isConnected || settledHidden.has(id) || hiddenWithin(twin.parentElement, root, view)) {
          continue;
        }
        const active = pictureNamed(view, twin);
        const instructions = active
          ? write.params.instructions.filter((instruction) => instruction.control !== "hide" && instruction.content?.imageNames === active)
          : [];
        const key = `${id}|${active}`;
        if (instructions.length === 0 || seen.has(key)) {
          continue;
        }
        seen.add(key);
        chosen.push({ ...write, params: { ...write.params, instructions } });
      }
      chosen.forEach((write) => this._chosen.add(write));
      return chosen;
    });
  }

  chooseStarting(page: HiddenPage | undefined, ops: IMessage[], op: IMessage): RequestMessage<string, WriteImageParams>[] {
    const writes = closesStartingScreen(op) ? this.chooseSettled(page, op.params?.openingPictures ?? []) : [];
    ops.splice(ops.indexOf(op), 0, ...writes);
    return writes;
  }

  chose(op: IMessage): boolean {
    return this._chosen.has(op);
  }

  protected standingBefore(page: HiddenPage, ops: readonly IMessage[]): (id: string, twin: HTMLElement) => string | undefined {
    const closes = ops.findIndex(closesStartingScreen);
    if (closes < 0) {
      return (id) => this.standing(id);
    }
    const writes = ops.slice(0, closes).map(requestOf).filter((op) => WriteImageMessage.type.isRequest(op)) as RequestMessage<string, WriteImageParams>[];
    return (_, twin) => {
      const written = writes.findLast(({ params }) => page.targets(params.target, params.elements).includes(twin));
      return written?.params.instructions.findLast(({ control, content }) => control !== "hide" && content)?.content?.imageNames;
    };
  }

  protected probed<T>(page: HiddenPage | undefined, read: (root: HTMLElement, view: Window) => T[]): T[] {
    return probed(this._host.overlay(), page, read) ?? [];
  }

  protected readPresence(
    page: HiddenPage,
    view: Window,
    { effects, bend }: PresenceElementsParams,
    read: (choices: readonly StylePictureChoice[], starts: ReadonlyMap<string, string>, later: (choice: StylePictureChoice) => boolean) => void,
  ): void {
    const twins = effects.flatMap((effect) => {
      const twin = page.byId(effect.element);
      return twin ? [{ effect, twin }] : [];
    });
    const later = new Set<string>();
    const starts = new Map<string, string>();
    for (const { effect, twin } of twins) {
      if (effect.arrival != null) {
        twin.setAttribute(PRESENCE_ATTRIBUTE, "initial");
      }
    }
    for (const choice of bend!.choices) {
      const holder = page.byId(choice.element);
      const around = twins.find(({ twin }) => holder && twin.contains(holder));
      if (around?.effect.arrival != null) {
        later.add(choice.element);
      }
      const mark = around?.twin.getAttribute(PRESENCE_ATTRIBUTE);
      if (holder && around?.effect.presence === "show" && (mark === "initial" || (mark === "hide" && around.effect.returns))) {
        starts.set(choice.element, pictureNamed(view, holder));
      }
    }
    for (const { effect, twin } of twins) {
      twin.setAttribute(PRESENCE_ATTRIBUTE, effect.presence);
    }
    read(bend!.choices, starts, (choice) => later.has(choice.element));
    for (const { effect, twin } of twins) {
      if (effect.presence === "show") {
        twin.removeAttribute(PRESENCE_ATTRIBUTE);
      }
    }
  }

  protected holdersIn(element: Element, bends: readonly Bend[]): [StylePictureChoice, HTMLElement][] {
    return bends.flatMap(({ choices }) =>
      choices.flatMap((choice): [StylePictureChoice, HTMLElement][] => {
        const holder = this._host.holder(choice.element);
        return holder && element.contains(holder) ? [[choice, holder]] : [];
      }),
    );
  }

  protected effectAround(choice: StylePictureChoice, effects: readonly Effect[]): Effect | undefined {
    const holder = this._host.element(choice.element);
    return holder && effects.find(({ element }) => this._host.element(element)?.contains(holder));
  }

  protected expect(bend: Bend): Promise<string[]> {
    return new Promise((resolve) => {
      this._due.push({ ...bend, bent: resolve });
    });
  }

  protected runNow(): void {
    if (!this._host.applying()) {
      this.run();
    }
  }

  protected async play(bend: Bend): Promise<string[]> {
    const moved: string[] = [];
    const ends = bend.choices.map((choice) => {
      const holder = this._host.holder(choice.element);
      return holder ? this.choose(bend, choice, holder, moved) : undefined;
    });
    await Promise.all(ends);
    return moved;
  }

  protected choose(bend: Bend, choice: StylePictureChoice, holder: HTMLElement, moved: string[]): Promise<unknown> {
    const ends: Promise<void>[] = [];
    const start = startNamed(choice, this._initial.get(holder));
    this._initial.delete(holder);
    if (start) {
      ends.push(this.draw(choice, start, holder));
    }
    const from = start?.picture;
    const sampled = this._host.sample(holder);
    const picture = holder.closest(`[${PRESENCE_ATTRIBUTE}="show"]`) ? sampled : (this._shown.get(holder) ?? sampled);
    this._shown.delete(holder);
    const standing = this.standing(choice.element);
    const write = choice.initial ? (from === picture ? undefined : writeOf(choice, picture, from)) : lineWriteOf(choice, picture, standing);
    const plays = write !== undefined && (write.instant || this._host.drawn(write.instructions));
    if (plays) {
      ends.push(this.draw(choice, write, holder));
      if (!write.instant) {
        moved.push(choice.element);
      }
    }
    this._host.report({
      element: choice.element,
      image: picture,
      bend: bend.id,
      stands: plays ? picture : (from ?? standing ?? ""),
      ...(plays || start ? { drew: true as const } : {}),
    });
    return Promise.all(ends);
  }

  protected draw(choice: StylePictureChoice, write: StylePictureWrite, holder: HTMLElement): Promise<void> {
    this._host.show(holder);
    return this._host.write(choice.target, write.instructions, [choice.element]);
  }

  standing(id: string): string | undefined {
    const drawn = this._host.holder(id)?.querySelectorAll(":scope > .image > [image]");
    return Array.from(drawn ?? []).at(-1)?.getAttribute("image") ?? undefined;
  }

  protected parkedAt(element: Element, arrival: number): Parked[] {
    return (this._parked.get(element) ?? []).filter((parked) => parked.arrival === arrival);
  }

  protected park(element: Element, parked: Parked): void {
    this._parked.set(element, [...(this._parked.get(element) ?? []), parked]);
  }

  protected unpark(element: Element, arrival: number): Parked[] {
    const taken = this.parkedAt(element, arrival);
    const left = (this._parked.get(element) ?? []).filter((parked) => !taken.includes(parked));
    if (left.length > 0) {
      this._parked.set(element, left);
    } else {
      this._parked.delete(element);
    }
    return taken;
  }

  protected discard({ choices }: Bend): void {
    this._host.discard(choices.flatMap(({ initial, writes }) => [...(initial ?? []), ...writes].flatMap(({ instructions }) => instructions)));
  }
}
