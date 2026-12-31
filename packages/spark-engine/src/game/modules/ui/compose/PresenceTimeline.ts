import { mayResizeBox, namesTransition } from "../../../core/utils/boxSizeStyles";
import { presenceLooks, type PresenceLooks, type PresenceScope } from "../../../core/utils/presenceStyleBlocks";
import { PRESENCE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { Element } from "../classes/helpers/Element";
import { AnimateElementsMessage } from "../classes/messages/AnimateElementsMessage";
import { PresenceElementsMessage, type PresenceMotion } from "../classes/messages/PresenceElementsMessage";
import type { StyleBends } from "../media/StyleBends";
import type { StyleBend } from "../media/StyleImagePort";
import { holdsContent, isWithin, type ElementTree } from "../tree/ElementTree";
import { PresenceRecords } from "../utils/presenceRecords";
import { departsTogether, grouped, joined, motionFlags } from "../utils/togetherMotions";
import type { BeatMotions } from "./BeatMotions";
import type { SettlingElements } from "./ComposePort";
import type { BeatWait } from "./Composition";
import { onceGone, outermostIn, returnsWithin } from "./departures";
import { PictureExits } from "./PictureExits";
import type {
  ContentKind,
  Departure,
  ElementEffect,
  LayoutDeparture,
  Leave,
  LeaveHide,
  PictureExit,
  PresenceRecord,
  Retirement,
  RetirementHolder,
  RetirementOptions,
  StandingPlace,
} from "./Presence";
import type { PresenceComposer, PresencePort } from "./PresencePort";
import { Returns } from "./Returns";
import type { SwapGroups } from "./SwapGroups";

const namesLayout = (value: string): boolean =>
  /(^|[\s,])layout([\s,]|$)/.test(value);

const holdsContentWithin = (el: Element): boolean => el.children.some((child) => holdsContent(child) || holdsContentWithin(child));

export class PresenceTimeline {
  protected _motion = false;

  protected _still = false;

  protected _endsTransitions = true;

  protected _inlineLayout = false;

  protected _inlineResize = false;

  protected _contents = new WeakMap<Element, Set<ContentKind>>();

  protected _presence = new PresenceRecords<Element, PresenceRecord>();

  protected readonly _presenceRoots = new WeakMap<Element, PresenceScope>();

  protected _leaving = new Map<Element, Leave>();

  protected _leavingScheduled = false;

  protected readonly _returning = new WeakSet<Element>();

  protected _retiring = new Set<Retirement>();

  protected _leavingRoots = new WeakSet<Element>();

  protected readonly _exits: PictureExits;

  protected readonly _returns: Returns;

  constructor(
    protected readonly _composer: PresenceComposer,
    protected readonly _motions: Pick<BeatMotions, "leaveHidden" | "own" | "settleBeat" | "settling" | "whileSettling">,
    protected readonly _styleBends: Pick<StyleBends<BeatWait>, "ask" | "askSoon" | "carried" | "ended" | "moving" | "owned" | "presence" | "settlePresence">,
    protected readonly _tree: Pick<ElementTree, "attached" | "findElements" | "inside" | "root" | "screenEdits">,
    protected readonly _swaps: Pick<SwapGroups, "afterEntry" | "arrive" | "forget" | "hold" | "leave" | "holdsBack" | "leavers" | "release" | "settle" | "still" | "waits" | "waitsWith">,
    protected readonly _port: PresencePort,
  ) {
    this._exits = new PictureExits(() => _port.epoch());
    this._returns = new Returns(_composer, _swaps, {
      leaving: () => [...this._retiring].filter(({ root, epoch }) => root === _tree.root && !this.superseded(epoch)),
      end: (retiring) => this.endNow(retiring),
    });
  }

  get still(): boolean {
    return this._still;
  }

  get retiring(): ReadonlySet<Retirement> {
    return this._retiring;
  }

  setMotion(motion: boolean, still = false, endsTransitions = true): void {
    this._endsTransitions = endsTransitions;
    if (!motion) {
      this._motions.settleBeat();
      this.settlePresence();
    }
    this._motion = motion;
    this._still = still;
  }

  endsTransitions(): boolean {
    return (!this._motion || this._motions.settling) && this._endsTransitions;
  }

  canMove(): boolean {
    const system = this._port.context()?.system;
    return (
      this._port.reactive() &&
      !this._still &&
      !this._port.replaying() &&
      !system?.simulating &&
      system?.transitions !== false
    );
  }

  moving(): boolean {
    return (
      this._motion &&
      this.canMove() &&
      (this._composer.kind !== "display" || this._composer.heldForBeat || this._port.beatPlaying())
    );
  }

  reset(): void {
    this._motions.settleBeat();
    this.settleRetired();
    this._exits.clear();
    this._inlineLayout = false;
    this._inlineResize = false;
  }

  forget(): void {
    this._motions.settleBeat();
    this._motion = false;
    this._endsTransitions = true;
    this._presence.clear();
    this._leaving.clear();
    this._swaps.forget();
  }

  forgetContents(): void {
    this._contents = new WeakMap();
  }

  dropRetired(): void {
    this._swaps.forget();
    this._returns.forget();
    for (const r of [...this._retiring]) {
      this._retiring.delete(r);
      this._port.destroyElement(r.element, false);
      r.pins.forEach((pin) => this._port.releaseRetiredLayout(pin));
    }
    this._exits.clear();
  }

  noteRoot(element: Element, scope: PresenceScope): void {
    this._presenceRoots.set(element, scope);
  }

  isRoot(element: Element): boolean {
    return this._presenceRoots.has(element);
  }

  noteLayoutStyle(
    style: Record<string, unknown> | null | undefined,
  ): void {
    if (!style) {
      return;
    }
    const named = namesTransition(style);
    for (const [key, value] of Object.entries(style)) {
      this._inlineResize ||= mayResizeBox(key, value, named);
      if (
        key.includes("transition") &&
        typeof value === "string" &&
        namesLayout(value)
      ) {
        this._inlineLayout = true;
      }
    }
  }

  mayResize(elements: readonly Element[]): boolean {
    return this._inlineResize || this._styleBends.moving || this.looksAround(elements, "resize");
  }

  resizesOnArrival(elements: readonly Element[]): boolean {
    return this.looksAround(elements, "arrivalResize");
  }

  protected looksAround(elements: readonly Element[], look: "resize" | "arrivalResize"): boolean {
    return elements.some((element) => this.rootsAround(element).some((root) => this.looksOf(this._presenceRoots.get(root)!)[look]));
  }

  boxEnd(element: Element): Element {
    return this.rootsAround(element).at(-1) ?? element;
  }

  protected rootsAround(element: Element | null): Element[] {
    return element ? [...(this.isRoot(element) ? [element] : []), ...this.rootsAround(element.parent)] : [];
  }

  transitionsLayout(): boolean {
    return this._inlineLayout || this._port.mountedScopes().some((scope) => this.looksOf(scope).layout);
  }

  styled(presence: PresenceMotion, elements: readonly Element[]): boolean {
    return elements.some((element) => this.looksOf(this.presenceScope(element))[presence]);
  }

  looksOf(scope: PresenceScope): PresenceLooks {
    return presenceLooks(this._port.program()?.sparkle, this._port.context()?.style as Record<string, unknown> | undefined, scope);
  }

  contentsOf(element: Element): Set<ContentKind> {
    let contents = this._contents.get(element);
    if (!contents) {
      contents = new Set();
      this._contents.set(element, contents);
    }
    return contents;
  }

  arrivesInGroup(elements: readonly Element[]): void {
    if (this.moving()) {
      this._swaps.arrive(elements);
    }
  }

  comesBack(place: StandingPlace, elements: readonly Element[], byStyle: boolean): void {
    this._returns.comesBack(place, elements, byStyle);
  }

  heldBack(element: Element): boolean {
    return this._swaps.waits(element);
  }

  waitsForLeaving(element: Element): boolean {
    return this._swaps.holdsBack(element);
  }

  leavesAtOnce(elements: readonly Element[]): boolean {
    return elements.length > 0 && elements.every((element) => this._swaps.still(element));
  }

  dropHeldBack(elements: readonly Element[]): boolean {
    const waiting = elements.filter((element) => this._swaps.waits(element) || this._returns.has(element));
    waiting.forEach((element) => {
      this._returns.release(element);
      this._swaps.release(element);
    });
    return elements.length > 0 && waiting.length === elements.length;
  }

  leavingGroup(): Element[] {
    return this._swaps.leavers();
  }

  waitsToArrive(element: Element): boolean {
    return this._presence.waits(element);
  }

  fadesFirst(element: Element): boolean {
    return this._presence.waits(element) && Boolean(this._presence.get(element)?.leave);
  }

  leavesUndrawn(element: Element): boolean {
    return Boolean(this._presence.get(element)?.leave?.draws);
  }

  aboutToLeave(element: Element): boolean {
    return this._leaving.has(element);
  }

  losesContent(element: Element): boolean {
    return this._leaving.has(element) || Boolean(this._presence.get(element)?.leave);
  }

  keepsLook(element: Element): boolean {
    const { presence, leave } = this._presence.get(element) ?? {};
    return (presence === "hide" && Boolean(leave)) || Boolean(this._leaving.get(element)?.moves) || this.insideLeaving(element);
  }

  insideLeaving(element: Element | null): boolean {
    return element?.parent ? this.keepsLook(element.parent) : false;
  }

  ownsPresence(bend: StyleBend<BeatWait>, element: Element): boolean {
    for (let node: Element | null = element; node; node = node.parent) {
      const records = this._presence.all(node);
      if (records.length > 0) {
        return records.some((record) => record.bend === bend);
      }
    }
    return false;
  }

  moves(element: Element, presence: PresenceMotion): boolean {
    for (let node: Element | null = element; node; node = node.parent) {
      const records = this._presence.all(node).filter((record) => record.presence === presence);
      const moves = presence === "hide" ? this._leaving.get(node)?.moves || records.length > 0 : records.some((record) => !record.bend?.asks);
      if (moves) {
        return true;
      }
    }
    return false;
  }

  noteLeavingRoot(element: Element): void {
    this._leavingRoots.add(element);
  }

  isLeavingRoot(element: Element): boolean {
    return this._leavingRoots.has(element);
  }

  insideLeavingRoot(element: Element): boolean {
    return this._tree.inside(element, this._leavingRoots);
  }

  live(element: Element): boolean {
    return this._tree.attached(element) && !this.isLeavingRoot(element) && !this.insideLeavingRoot(element);
  }

  hiddenOnceSettled(beat: BeatWait): (element: Element) => boolean {
    const hidden = new WeakSet(this._motions.leaveHidden(beat));
    return (element) => this.settledHidden(element, hidden);
  }

  settlingElements(beat: BeatWait): SettlingElements {
    const leaving = this._tree.root ? outermostIn(this._tree.root, this._leavingRoots) : [];
    const retired = [...this._retiring].filter((retiring) => retiring.root === this._tree.root).map((retiring) => retiring.element);
    const gone = [...retired, ...leaving];
    const goneRoots = new WeakSet(gone);
    const hidden = this._motions.leaveHidden(beat).filter(
      (element) => this._tree.attached(element) && !goneRoots.has(element) && !this._tree.inside(element, goneRoots),
    );
    return { gone, hidden };
  }

  retiringNames(): string[][] {
    return [...this._retiring]
      .filter((r) => r.stays || !departsTogether({ retiring: r }))
      .map((r) => [...r.held, ...(r.stays && r.closes ? r.element.name.split(" ").slice(0, 1) : [])]);
  }

  arrives(element: Element, kind: ContentKind, moving: boolean, turns = false): boolean {
    const contents = this.contentsOf(element);
    const pending = this._leaving.get(element);
    this._leaving.delete(element);
    this._styleBends.askSoon();
    const outgoing = pending ?? this._presence.get(element)?.leave;
    if (outgoing) {
      this.leavesForGood(outgoing);
    }
    if (outgoing && (outgoing.kind !== kind || (pending && kind === "text"))) {
      outgoing.hide(true);
    }
    if (pending?.moves) {
      this.catchUpWithin(element);
    }
    const shown = Boolean(pending) || (contents.size > 0 && !this._presence.waits(element));
    contents.add(kind);
    if (!shown && !outgoing && !turns && moving) {
      this._swaps.arrive([element]);
    }
    return !shown && moving && (Boolean(outgoing) || this.styled("show", [element]) || (turns && this.styled("hide", [element])));
  }

  leaves(element: Element, kind: ContentKind, hide: LeaveHide, draws = false): boolean {
    this._exits.settle(element);
    const departing =
      this._leaving.get(element) ?? this._presence.get(element)?.leave;
    if (this.moving() && departing) {
      if (departing.shownLater) {
        this.leavesForGood(departing);
        this._presence.dropLater(element);
        this._port.updateElement(element, { attributes: { [PRESENCE_ATTRIBUTE]: "hide" } });
      }
      if (this.contentsOf(element).delete(kind) && departing.kind !== kind) {
        const first = departing.hide;
        departing.hide = (keepShown) => {
          hide(true);
          first(keepShown);
        };
      }
      return true;
    }
    const contents = this.contentsOf(element);
    if (!contents.delete(kind) || contents.size > 0 || this._swaps.release(element) || !this.moving() || this._presence.waits(element)) {
      return false;
    }
    const moves = this.styled("hide", [element]) && !this._swaps.still(element);
    if (!moves && !this.styled("show", [element])) {
      return false;
    }
    const turn = moves ? this._swaps.leave(element, true) : undefined;
    this._leaving.set(element, { kind, hide, moves, ...(draws ? { draws } : {}), ...(turn ? { turn, stays: true } : {}) });
    if (!this._leavingScheduled) {
      this._leavingScheduled = true;
      queueMicrotask(() => this.startLeaving());
    }
    return true;
  }

  finishLeaves(kind: ContentKind, within: (element: Element) => boolean): void {
    this._styleBends.askSoon();
    for (const [element, leave] of [...this._leaving]) {
      if (leave.kind === kind && within(element)) {
        this._leaving.delete(element);
        leave.hide(false);
      }
    }
    for (const [element, motion] of [...this._presence]) {
      if (motion.presence === "hide" && motion.leave?.kind === kind && within(element)) {
        this._presence.delete(element);
        motion.leave.hide(false);
      }
    }
  }

  presenceMark(
    element: Element,
    arrives: boolean,
    later?: "drop" | "wait",
    turns = false,
  ): Record<string, string | null> {
    this._leaving.delete(element);
    if (later === "wait" && this.waitsBehindLeave(element)) {
      return {};
    }
    this._exits.settle(element);
    this._styleBends.askSoon();
    if (arrives) {
      const leave = this._presence.get(element)?.leave;
      this._presence.delete(element);
      if (leave) {
        this._returning.add(element);
        this.leavesForGood(leave);
        leave.hide(true);
        this.catchUpWithin(element);
        return {};
      }
      if (turns) {
        this._returning.add(element);
        return {};
      }
      return { [PRESENCE_ATTRIBUTE]: "initial" };
    }
    if (later === "wait") {
      this.arrivesInGroup([element]);
      return this._presence.wait(element);
    }
    if (!later && this.fadesFirst(element)) {
      return {};
    }
    if (this._presence.get(element)?.presence === "hide" || (later && this._presence.hasLater(element))) {
      this._presence.delete(element);
      return { [PRESENCE_ATTRIBUTE]: null };
    }
    return {};
  }

  protected waitsBehindLeave(element: Element): boolean {
    const leave = this._presence.get(element)?.leave;
    if (!leave && !this._exits.fades(element)) {
      return false;
    }
    if (leave && !leave.shownLater) {
      const { kind, hide } = leave;
      leave.shownLater = hide;
      leave.hide = () => {
        if (kind === "text") {
          hide(true);
        }
      };
    }
    this._styleBends.askSoon();
    this._presence.waitBehind(element);
    return true;
  }

  protected leavesForGood(leave: Leave): void {
    leave.hide = leave.shownLater ?? leave.hide;
    delete leave.shownLater;
  }

  settleMark(element: Element, fading = false): Record<string, string | null> {
    this._leaving.delete(element);
    this._exits.settle(element);
    this._styleBends.askSoon();
    if (fading && this._presence.running(element)?.presence === "show") {
      return {};
    }
    return this._presence.delete(element) ? { [PRESENCE_ATTRIBUTE]: null } : {};
  }

  arrive(elements: Element[]): void {
    if (elements.length === 0) {
      return;
    }
    for (const element of elements) {
      this._port.updateElement(element, {
        attributes: this.presenceMark(element, true),
      });
    }
    void this.present(elements, "show");
  }

  present(
    elements: Element[],
    presence: PresenceMotion,
    record?: (element: Element) => Omit<PresenceRecord, "presence">,
    beat: BeatWait | null = this._composer.composingBeat() ?? null,
    owner: BeatWait | undefined = beat ?? undefined,
  ): Promise<Set<Element>> {
    if (presence === "show" && beat) {
      const groups = grouped(elements, (element) => this.presenceRoot(element));
      if (groups.length > 1) {
        return joined(groups.map((group) => this.present(group, presence, record, beat, owner)));
      }
    }
    const bend = this._styleBends.presence(elements, presence, (element) => this._returning.has(element));
    const motions = new Map<Element, PresenceRecord>();
    for (const element of elements) {
      const returns = presence === "show" && this._returning.delete(element);
      const motion = { presence, ...record?.(element), ...(bend ? { bend } : {}), ...(returns ? { returns } : {}) };
      motions.set(element, motion);
      this._presence.set(element, motion);
    }
    if (bend && beat) {
      bend.beat = beat;
    }
    if (bend && owner) {
      bend.number = owner.number;
    }
    const play = () => {
      const owned = elements.filter((element) => this._presence.holds(element, motions.get(element)));
      const carried = bend && this._styleBends.owned(bend);
      return owned.length === 0
        ? Promise.resolve(new Set<Element>())
        : this.emitPresence(owned, presence, motions, carried, !owner && !this._composer.composing && !bend);
    };
    if (!beat) {
      return play();
    }
    if (presence === "show") {
      return this.ownArrival(beat, elements, motions, play);
    }
    this.ownDeparture(beat, elements, motions, play);
    return Promise.resolve(new Set());
  }

  playPresence(elements: Element[], presence: PresenceMotion): Promise<unknown> {
    this._composer.flush();
    return this._port.emitSettled(PresenceElementsMessage.type.request({ effects: elements.map((el) => ({ element: el.id, presence })) }));
  }

  async animateElements(effects: ElementEffect[], leaving = false, stays = false): Promise<number[] | undefined> {
    if (effects.length === 0 || this._port.replaying()) {
      return [];
    }
    this._tree.screenEdits += 1;
    this._composer.flush();
    const groups = leaving ? [effects] : grouped(effects, ({ element }) => this._swaps.waitsWith(element));
    if (groups.length > 1) {
      return (await Promise.all(groups.map((group) => this.animateElements(group)))).flatMap((played) => played ?? []);
    }
    const played = this._port.emitSettled(
      AnimateElementsMessage.type.request({
        effects: effects.map((e) => ({
          element: e.element.id,
          animations: e.animations,
          ...(leaving ? { lifts: true, removed: true } : {}),
          ...(stays ? { stays } : {}),
        })),
      }),
    );
    return played;
  }

  endAnimations(elements: readonly Element[]): void {
    if (elements.length === 0) {
      return;
    }
    this._composer.flush();
    for (const group of grouped(elements, (element) => this._swaps.waitsWith(element))) {
      void this._port.emitSettled(
        AnimateElementsMessage.type.request({
          effects: group.map(({ id }) => ({ element: id, animations: [] })),
          settle: true,
        }),
      );
    }
  }

  beginRetirement(element: Element, { pins = [], holders, swaps, closes, moves = true, place }: RetirementOptions = {}): Retirement {
    const turn = moves && !swaps ? this._swaps.leave(element) : undefined;
    const retiring: Retirement = {
      ...(swaps ? { swaps, stays: true } : {}),
      ...(closes ? { closes } : {}),
      ...(turn ? { turn, stays: true } : {}),
      ...(place ? { place } : {}),
      held: this._port.namesIn(element),
      element,
      epoch: this._port.epoch(),
      root: this._tree.root,
      pins,
      ...(holders ? { holders: new Set(holders) } : {}),
    };
    element.remove();
    this._retiring.add(retiring);
    return retiring;
  }

  retireElement(element: Element, swaps = false, place?: StandingPlace): void {
    this.leaveByStyle(this.beginRetirement(element, { swaps, place }));
  }

  layoutsLeavingWithin(element: Element): Departure[] {
    return [...this._retiring].filter(({ closes, element: { parent } }) => closes && parent !== null && isWithin(parent, element));
  }

  retireLayout(element: Element, { place, pins, styled, effects, after, inside = [] }: LayoutDeparture): void {
    const beat = this._composer.composingBeat();
    const holders: RetirementHolder[] = [
      ...(styled ? ["presence" as const] : []),
      ...(effects.length > 0 || (after && beat) ? ["beside" as const] : []),
      ...(inside.length > 0 ? ["inside" as const] : []),
    ];
    const retiring = this.beginRetirement(element, { place, pins, holders, closes: true, moves: styled || effects.length > 0 || inside.length > 0 });
    this.holdFor(retiring, inside);
    if (after && beat) {
      this.leaveAfter(beat, retiring, after, styled, effects);
      return;
    }
    if (styled) {
      this.leaveByStyle(retiring);
    }
    if (effects.length > 0) {
      this.leaveByEffects(retiring, effects);
    }
    if (holders.length === 0) {
      this.retireNow(retiring);
    }
  }

  retire(r: Retirement, holder?: RetirementHolder): void {
    if (!this._retiring.has(r)) {
      return;
    }
    if (r.holders && holder) {
      r.holders.delete(holder);
      if (r.holders.size > 0) {
        return;
      }
    }
    const superseded = this.superseded(r.epoch) && r.root !== this._tree.root;
    const { turn } = r;
    delete r.turn;
    if (turn && !superseded && !this._motions.settling) {
      turn.ended(() => this.retire(r));
      return;
    }
    if (superseded) {
      this._retiring.delete(r);
      this._port.endRegionsWithin(r.element);
    } else {
      this._composer.flush();
      this._retiring.delete(r);
      this._port.destroyElement(r.element, true);
      this._composer.sendRetired(Boolean(r.stays) || !departsTogether({ retiring: r }));
    }
    this.letGo(r);
  }

  protected letGo(r: Retirement): void {
    r.pins.forEach((pin) => this._port.releaseRetiredLayout(pin));
    r.gone?.forEach((work) => work());
  }

  protected endNow(r: Retirement): void {
    this._retiring.delete(r);
    this._presence.delete(r.element);
    this._port.destroyElement(r.element, false);
    this.letGo(r);
  }

  retireNow(r: Retirement): void {
    this._presence.delete(r.element);
    this.retire(r);
  }

  beginExit(elements: Element[]): PictureExit {
    return this._exits.begin(elements);
  }

  fadesOut(element: Element): boolean {
    return this._exits.fades(element);
  }

  exitsWithin(roots: readonly Element[]): boolean {
    return this._exits.within(roots);
  }

  afterExits(roots: readonly Element[], work: (cut?: boolean) => void): boolean {
    return this._exits.after(roots, work);
  }

  exiting(target: string): boolean {
    return this._exits.holds(() => this._tree.findElements(target, true, undefined, "all"));
  }

  exitingElements(): Element[] {
    return this._exits.elements();
  }

  dropExits(drops: (element: Element) => boolean): void {
    if (this._exits.cut(drops)) {
      this._composer.schedule();
    }
  }

  endExit(exit: PictureExit): void {
    if (this._exits.end(exit, () => this._composer.flush())) {
      this._composer.sendRetired(true);
    }
  }

  protected holdFor(retiring: Retirement, inside: readonly Departure[]): void {
    onceGone(inside, () => this.retire(retiring, "inside"));
  }

  protected leaveByStyle(retiring: Retirement): void {
    const beat = this._composer.composingBeat();
    const ended = this.present([retiring.element], "hide", () => ({ retiring }));
    if (!beat) {
      void ended.then(() => this.retire(retiring, "presence"));
    }
  }

  protected leaveByEffects(retiring: Retirement, effects: ElementEffect[]): void {
    const beat = this._composer.composingBeat();
    const start = () => this.animateElements(effects, true, retiring.stays);
    const release = () => this.retire(retiring, "beside");
    if (beat) {
      this.ownClosing(beat, start, release);
    } else {
      void start().then(release);
    }
  }

  protected leaveAfter(
    beat: BeatWait,
    retiring: Retirement,
    after: Promise<unknown>,
    styled: boolean,
    effects: ElementEffect[],
  ): void {
    this._composer.holds.startsLater(retiring.element);
    const leave = () => {
      const left = this._retiring.has(retiring)
        ? Promise.all([
            styled ? this.present([retiring.element], "hide", () => ({ retiring }), null, beat) : undefined,
            this.animateElements(effects, true, retiring.stays),
          ])
        : undefined;
      this._composer.holdStarted(retiring.element, beat);
      return left;
    };
    const start = () => {
      void this.animateElements([{ element: retiring.element, animations: [] }], true, retiring.stays);
      return after.then(leave);
    };
    this.ownClosing(beat, start, () => {
      this._presence.delete(retiring.element);
      retiring.holders?.delete("presence");
      this.retire(retiring, "beside");
    });
  }

  protected ownClosing(beat: BeatWait, start: () => Promise<unknown>, end: () => void): void {
    this._motions.own(beat, { phase: "leave", together: true, start, finish: end, settle: end });
  }

  protected superseded(epoch: number): boolean {
    return this._port.epoch() !== epoch;
  }

  protected presenceRoot(element: Element): Element | undefined {
    let node: Element | null = element;
    while (node && !this._presenceRoots.has(node)) {
      node = node.parent;
    }
    return node ?? undefined;
  }

  protected presenceScope(element: Element): PresenceScope {
    const root = this.presenceRoot(element);
    return (root && this._presenceRoots.get(root)) ?? {};
  }

  protected settledHidden(element: Element, hidden: WeakSet<Element>): boolean {
    if (this._leavingRoots.has(element) || this.insideLeavingRoot(element) || hidden.has(element) || this._tree.inside(element, hidden)) {
      return true;
    }
    for (let at: Element | null = element.parent; at; at = at.parent) {
      if (this._port.keptHidden(at)) {
        return true;
      }
    }
    return false;
  }

  protected startLeaving(): void {
    this._leavingScheduled = false;
    const leaving = [...this._leaving];
    this._leaving.clear();
    for (const [element, leave] of leaving) {
      if (!leave.moves && this._tree.attached(element)) {
        this._presence.delete(element);
        leave.hide(false);
      }
    }
    for (const [element, leave] of leaving.filter(([el, { moves }]) => moves && this._tree.attached(el))) {
      void this.present([element], "hide", () => ({ leave })).then((ended) => {
        if (ended.has(element) && this._tree.attached(element)) {
          const record = this._presence.get(element);
          if (leave.turn && record?.leave === leave) {
            this.settlePresenceRecord(element, record, true);
          } else {
            this._composer.sendAlone(() => this.endLeaving(element, leave));
          }
          void this._styleBends.ask();
        }
      });
    }
  }

  protected settlePresence(): void {
    const leaving = [...this._leaving];
    this._leaving.clear();
    const motions = [...this._presence];
    const settleBends = this.settlingBends(motions);
    this._presence.clear();
    this._motions.whileSettling(() => {
      for (const [element, leave] of leaving) {
        if (this._tree.attached(element)) {
          leave.hide(false);
        }
      }
      for (const [element, motion] of motions) {
        this.settlePresenceRecord(element, motion);
      }
      settleBends();
    });
    this.settleRetired();
  }

  protected settleRetired(): void {
    this._motions.whileSettling(() => {
      for (const retiring of [...this._retiring]) {
        this.retireNow(retiring);
      }
      this._swaps.settle();
    });
    this._returns.forget();
  }

  protected endLeaving(element: Element, leave: Leave): void {
    leave.hide(false);
    this.catchUpWithin(element);
  }

  protected catchUpWithin(element: Element): void {
    const inner = element.children.filter((child) => !holdsContent(child) && this._tree.attached(child) && holdsContentWithin(child));
    if (inner.length === 0) {
      return;
    }
    const visit = (el: Element) => {
      for (const kind of ["text", "image"] as const) {
        if (this.contentsOf(el).has(kind)) {
          this._port.rewrite(kind, el);
        }
      }
      el.children.forEach(visit);
    };
    inner.forEach(visit);
    this._port.rewriteRemounted(inner);
  }

  protected settlingBends(motions: Iterable<[Element, PresenceRecord]>): () => void {
    return this._styleBends.settlePresence([...motions].flatMap(([, { bend }]) => bend ?? []));
  }

  protected settlePresenceRecord(element: Element, motion: PresenceRecord, alone = false): void {
    const turn = motion.leave?.turn;
    if (turn && !this._motions.settling && this._tree.attached(element)) {
      delete motion.leave!.turn;
      turn.ended(() => {
        if (this._presence.holds(element, motion)) {
          this.settlePresenceRecord(element, motion);
        }
      });
      return;
    }
    this._presence.remove(element, motion);
    if (motion.retiring) {
      this.retire(motion.retiring, "presence");
    } else if (!this._tree.attached(element)) {
      return;
    } else if (motion.leave) {
      const { leave } = motion;
      const end = () => this.endLeaving(element, leave);
      if (alone) {
        this._composer.sendAlone(end);
      } else {
        end();
      }
    } else {
      this._port.updateElement(element, {
        attributes: { [PRESENCE_ATTRIBUTE]: null },
      });
    }
  }

  protected settleHeld(motions: ReadonlyMap<Element, PresenceRecord>, alone = false): void {
    const settleBends = this.settlingBends(motions);
    for (const [element, motion] of motions) {
      if (this._presence.holds(element, motion)) {
        this.settlePresenceRecord(element, motion, alone);
      }
    }
    settleBends();
  }

  protected ownArrival(
    beat: BeatWait,
    elements: Element[],
    motions: ReadonlyMap<Element, PresenceRecord>,
    play: () => Promise<Set<Element>>,
  ): Promise<Set<Element>> {
    let done = false;
    return new Promise((resolve) => {
      this._motions.own(beat, {
        phase: "arrive",
        together: true,
        shows: elements,
        start: play,
        finish: () => {
          done = true;
          resolve(new Set(elements));
        },
        settle: () => {
          if (!done) {
            done = true;
            this.settleHeld(motions);
          }
          resolve(new Set());
        },
      });
    });
  }

  protected ownDeparture(
    beat: BeatWait,
    elements: Element[],
    motions: ReadonlyMap<Element, PresenceRecord>,
    play: () => Promise<Set<Element>>,
  ): void {
    let done = false;
    const end = (alone = false) => {
      if (!done) {
        done = true;
        this.settleHeld(motions, alone);
      }
    };
    const together = [...motions.values()].every(departsTogether);
    this._motions.own(beat, {
      phase: "leave",
      ...(together ? { together } : {}),
      ...([...motions.values()].some((motion) => motion.retiring?.swaps) ? { drops: true } : {}),
      hides: elements,
      start: () =>
        play().then((ended) => {
          if (done) {
            return new Set(elements);
          }
          for (const element of ended) {
            this._presence.set(element, motions.get(element)!);
          }
          return ended;
        }),
      finish: () => end(together),
      settle: () => end(),
    });
  }

  protected emitPresence(
    elements: Element[],
    presence: PresenceMotion,
    motions: Map<Element, PresenceRecord>,
    bend?: StyleBend<BeatWait>,
    unowned = false,
  ): Promise<Set<Element>> {
    const later = motions.get(elements[0]!)?.arrival != null;
    const joins = this._composer.grouping || (unowned && !later);
    if (!joins) {
      this._composer.flush();
    }
    const flags = motionFlags(elements, motions, presence, (element) => this._port.keepsRoom(element));
    const continued = new Map(elements.map((element) => [element.id, this._returns.continues(element)]));
    let carried = bend && !bend.settled ? this._styleBends.carried(bend, (element) => returnsWithin(element, motions)) : undefined;
    const played = this._presence.play(elements, motions, (effects) => {
      const carries = carried;
      carried = undefined;
      const request = PresenceElementsMessage.type.request({
        effects: effects.map(({ element, ...arrival }) => ({ element, presence, ...arrival, ...flags.get(element), ...continued.get(element) })),
        ...(carries ? { bend: carries } : {}),
      });
      if (joins) {
        return this._port.settled(request.method, this._composer.ask(request));
      }
      return carries && !this._composer.composing
        ? this._port.settled(request.method, this._composer.sendBend(request, bend!.number ?? bend!.beat?.number))
        : this._port.emitSettled(request);
    });
    this._returns.takeOver(elements);
    const bent = bend ? played.then(() => this._styleBends.ended(bend)) : undefined;
    return Promise.all([played, bent]).then(() => {
      const ended = new Set<Element>();
      for (const [element, motion] of motions) {
        if (motion.leave?.turn ? this._presence.holds(element, motion) : this._presence.remove(element, motion)) {
          ended.add(element);
        }
      }
      if (presence === "show") {
        void this._styleBends.ask();
      }
      return ended;
    });
  }
}
