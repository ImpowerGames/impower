import {
  PRESENCE_ATTRIBUTE,
  carriesComponentName,
  isBuiltInLineKind,
  isContent,
  kindOf,
  matchesSelector,
  takesKindProp,
  toDataAttributeName,
  lineName,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode } from "@impower/sparkdown/src/compiler/types";
import type { Event } from "../../../core/types/Event";
import { ownEntry } from "../../../core/utils/ownEntry";
import { Element, type ElementChanges } from "../classes/helpers/Element";
import { CONTENT_TAGS, type LayoutCatalog, type NamesRead } from "../inspect/LayoutCatalog";
import type { MountedLayout } from "../navigation/MountedLayouts";
import type { LineLabels } from "../state/UIStateStore";
import type { ElementState } from "../types/ElementState";
import { isPagePlace, PAGE } from "../types/PageState";
import type { TextReasonRule } from "../types/TextReason";
import type { LiveClears } from "../utils/liveClears";

export type LeavingRead = "skip" | "keep";

export const holdsContent = (el: Element): boolean => el.name.split(" ").some((c) => CONTENT_TAGS.has(c));

const isChoice = (target: string): boolean => target.split(" ")[0] === "choice";

export class ElementTree {
  screenEdits = 0;

  protected _root?: Element;

  protected readonly _byId = new Map<string, Element>();

  protected _revision = 0;

  protected _searchesRevision = -1;

  protected readonly _searches = new Map<Element, Map<string, readonly Element[]>>();

  protected readonly _elementPaths = new WeakMap<Element, string>();

  protected readonly _writtenNames = new WeakMap<Element, string>();

  protected readonly _contentKinds = new WeakMap<Element, string>();

  protected readonly _templateKinds = new WeakMap<Element, string>();

  protected readonly _layoutRoots = new WeakSet<Element>();

  protected readonly _limits = new WeakMap<Element, LineLabels>();

  protected readonly _streamElements = new WeakSet<Element>();

  protected readonly _castElements = new WeakSet<Element>();

  protected readonly _slots = new WeakMap<Element, Element[]>();

  protected readonly _pageElements = new WeakSet<Element>();

  protected readonly _entryUpdates = new Map<string, { style: Set<string>; attributes: Set<string> }>();

  protected _events: Partial<
    Record<string, Record<string, (event: Event) => void>>
  > = {};

  protected readonly _changes: ElementChanges = {
    attached: (parent, child) => {
      this._revision += 1;
      if (this._byId.get(parent.id) === parent) {
        this.index(child);
      }
    },
    detached: (child) => {
      this._revision += 1;
      this.unindex(child);
    },
    moved: () => {
      this._revision += 1;
    },
  };

  constructor(
    protected readonly _catalog: Pick<LayoutCatalog, "nodePath" | "isSlotPath" | "isMarked">,
    protected readonly _clears: Pick<LiveClears, "marks">,
    protected readonly _insideLeaving: (el: Element) => boolean,
    protected readonly _layoutOf: (el: Element) => Pick<MountedLayout, "element" | "key" | "name"> | undefined = () => undefined,
  ) {}

  get root(): Element | undefined {
    return this._root;
  }

  set root(root: Element | undefined) {
    if (this._root === root) {
      return;
    }
    this._root = root;
    this._byId.clear();
    this._searches.clear();
    if (root) {
      this.index(root);
    }
  }

  create(parent: Element | null, id: string, type: string, name: string, before?: Element | null): Element {
    return new Element(parent, id, type, name, before, this._changes);
  }

  findElementById(id: string): Element | undefined {
    return this._byId.get(id);
  }

  protected index(element: Element): void {
    this._byId.set(element.id, element);
    for (const child of element.children) {
      this.index(child);
    }
  }

  protected unindex(element: Element): void {
    if (this._byId.get(element.id) === element) {
      this._byId.delete(element.id);
    }
    for (const child of element.children) {
      this.unindex(child);
    }
  }

  noteSlots(el: Element): void {
    this._slots.set(el, this.slotsOf(el));
  }

  forgetSlots(el: Element): void {
    this._slots.delete(el);
  }

  slotsReplaced(el: Element): boolean {
    const slots = this._slots.get(el);
    if (!slots) {
      return false;
    }
    const now = this.slotsOf(el);
    return now.length !== slots.length || now.some((slot) => !slots.includes(slot));
  }

  protected slotsOf(el: Element): Element[] {
    return el.children.filter(
      (child) =>
        child.children.length === 0 &&
        child.name.split(" ").some((c) => c === "text" || c === "stroke"),
    );
  }

  noteEntryUpdate(element: Element, state: ElementState | undefined): void {
    const style = state?.style ? Object.keys(state.style) : [];
    const attributes = Object.keys(state?.attributes ?? {}).filter(
      (name) => name !== PRESENCE_ATTRIBUTE,
    );
    if ((style.length === 0 && attributes.length === 0) || !this.insideStream(element)) {
      return;
    }
    let updated = this._entryUpdates.get(element.id);
    if (!updated) {
      updated = { style: new Set(), attributes: new Set() };
      this._entryUpdates.set(element.id, updated);
    }
    style.forEach((key) => updated!.style.add(key));
    attributes.forEach((name) => updated!.attributes.add(name));
  }

  takeEntryUpdates(
    element: Element,
    style: Record<string, string | null>,
    attributes: Record<string, string | null>,
  ): ElementState | undefined {
    const updated = this._entryUpdates.get(element.id);
    if (!updated) {
      return undefined;
    }
    this._entryUpdates.delete(element.id);
    const restated = (keys: Set<string>, created: Record<string, string | null>) =>
      Object.fromEntries([...keys].map((key) => [key, ownEntry(created, key) ?? null]));
    return {
      ...(updated.style.size > 0 ? { style: restated(updated.style, style) } : {}),
      ...(updated.attributes.size > 0 ? { attributes: restated(updated.attributes, attributes) } : {}),
    };
  }

  get listens(): boolean {
    return Object.values(this._events).some((handlers) => Object.keys(handlers ?? {}).length > 0);
  }

  listensOn(id: string): boolean {
    return Object.values(this._events).some((handlers) => handlers && Object.hasOwn(handlers, id));
  }

  listener(event: string, id: string): ((event: Event) => void) | undefined {
    return this._events[event]?.[id];
  }

  listen(event: string, id: string, respond: (event: Event) => void): void {
    (this._events[event] ??= {})[id] = respond;
  }

  unlisten(event: string, id: string): void {
    delete this._events[event]?.[id];
  }

  forgetListeners(): void {
    this._events = {};
  }

  dropListeners(ids: readonly string[]): { event: string; id: string }[] {
    const dropped: { event: string; id: string }[] = [];
    for (const [event, byId] of Object.entries(this._events)) {
      for (const id of ids) {
        if (byId && id in byId) {
          delete byId[id];
          dropped.push({ event, id });
        }
      }
    }
    return dropped;
  }

  noteLayoutRoot(el: Element, lineName: string): void {
    this._layoutRoots.add(el);
    this._writtenNames.set(el, lineName);
  }

  noteNames(el: Element, node: ElementNode): void {
    const takesKind = takesKindProp(node);
    const kind = kindOf(node, isContent(node) ? this.kindAround(el) : undefined);
    if (!takesKind && !carriesComponentName(node) && ![node.tag, ...node.classes].some(isBuiltInLineKind)) {
      return;
    }
    if (kind) {
      (isContent(node) ? this._contentKinds : this._templateKinds).set(el, kind);
    }
    this._writtenNames.set(el, lineName(node, kind));
    if (takesKind) {
      this._revision += 1;
    }
  }

  protected kindAround(el: Element): string | undefined {
    const layout = this._layoutOf(el);
    for (let at = el.parent; at && at !== layout?.element; at = at.parent) {
      const kind = this._templateKinds.get(at);
      if (kind) {
        return kind;
      }
    }
    return layout?.name;
  }

  contentKind(el: Element): string | undefined {
    return this._contentKinds.get(el);
  }

  notePath(el: Element, node: ElementNode, base: string | undefined): void {
    const path = this._catalog.nodePath(node);
    if (path !== undefined && base !== undefined) {
      this._elementPaths.set(el, `${base}${path}`);
    }
  }

  protected lineName(el: Element): string {
    return this._writtenNames.get(el) ?? el.name;
  }

  protected isNamed(el: Element, target: string): boolean {
    return el.name === target || this.lineName(el) === target;
  }

  protected matchesLine(el: Element, target: string): boolean {
    return matchesSelector(this.lineName(el), target);
  }

  answersTo(el: Element, target: string): boolean {
    return el.isMatch(target) || (this._writtenNames.has(el) && this.matchesLine(el, target));
  }

  protected named(elements: readonly Element[], target: string, names: NamesRead): Element[] {
    return elements.filter(
      (el) => (names === "all" && !this._layoutRoots.has(el) && !this._contentKinds.has(el)) || this.matchesLine(el, target),
    );
  }

  passedBy(el: Element, target: string, passed: readonly string[] | undefined): boolean {
    if (!passed?.length || isChoice(target)) {
      return false;
    }
    const layout = this._layoutOf(el);
    return layout !== undefined && passed.includes(layout.key);
  }

  elementPath(el: Element): string | undefined {
    return this._elementPaths.get(el);
  }

  isSlotElement(el: Element): boolean {
    const path = this.elementPath(el);
    return path === undefined || this._catalog.isSlotPath(path);
  }

  limit(element: Element, props: Record<string, unknown>): void {
    const labels: LineLabels = {};
    for (const key of ["variant", "speaker"] as const) {
      const value = props[key];
      if (value != null && value !== "") labels[key] = String(value);
    }
    if (labels.variant || labels.speaker) {
      this._limits.set(element, labels);
    }
  }

  relimit(element: Element, attribute: string, value: string | null): void {
    for (const key of ["variant", "speaker"] as const) {
      if (attribute === toDataAttributeName(key)) {
        const labels: LineLabels = { ...this._limits.get(element) };
        if (value) {
          labels[key] = value;
        } else {
          delete labels[key];
        }
        if (labels.variant || labels.speaker) {
          this._limits.set(element, labels);
        } else {
          this._limits.delete(element);
        }
      }
    }
  }

  limited(element: Element): boolean {
    return this._limits.has(element);
  }

  admits(element: Element, line: LineLabels | undefined, target: string): boolean {
    return this.fits(element, line) && !this.passedBy(element, target, line?.passed);
  }

  protected fits(element: Element, line: LineLabels | undefined): boolean {
    const limit = this._limits.get(element);
    return (
      !limit ||
      ((!limit.variant || limit.variant === line?.variant) &&
        (!limit.speaker || limit.speaker === line?.speaker))
    );
  }

  noteStream(el: Element): void {
    this._streamElements.add(el);
  }

  noteCast(el: Element): void {
    this._castElements.add(el);
  }

  notePageElement(el: Element): void {
    this._pageElements.add(el);
  }

  protected isPage(el: Element): boolean {
    const layout = this._layoutOf(el);
    return layout !== undefined && layout.element !== el && isPagePlace(layout.name, el.name);
  }

  pagesIn(root: Element): Element[] {
    return this.searchForAll(root, PAGE).filter((el) => this.isPage(el) && !this._insideLeaving(el));
  }

  page(): Element | undefined {
    return this._root && this.pagesIn(this._root)[0];
  }

  inside(el: Element, holders: WeakSet<Element>): boolean {
    for (let node = el.parent; node; node = node.parent) {
      if (holders.has(node)) {
        return true;
      }
    }
    return false;
  }

  attached(el: Element): boolean {
    let node = el;
    while (node.parent) {
      if (!node.parent.children.includes(node)) {
        return false;
      }
      node = node.parent;
    }
    return node === this._root;
  }

  insideStream(el: Element): boolean {
    return this.inside(el, this._streamElements);
  }

  insideCast(el: Element): boolean {
    return this.inside(el, this._castElements);
  }

  entryTargets(roots: readonly Element[], target: string, names: NamesRead = "line"): Element[] {
    return this.writeTargets(
      this.named(
        roots.flatMap((root) =>
          this.answersTo(root, target)
            ? [root, ...this.searchForAll(root, target)]
            : this.searchForAll(root, target),
        ),
        target,
        names,
      ).filter((el) => !this._insideLeaving(el)),
      target,
      true,
    );
  }

  insideLeaving(el: Element): boolean {
    return this._insideLeaving(el);
  }

  writeCandidates(name: string, names: NamesRead = "line", leaving: LeavingRead = "skip"): Element[] {
    return this._root
      ? this.named(this.searchForAll(this._root, name), name, names).filter(
          (el) =>
            !(
              this._streamElements.has(el) ||
              this._castElements.has(el) ||
              this._pageElements.has(el) ||
              this.isPage(el) ||
              this.insideStream(el) ||
              this.insideCast(el) ||
              (leaving === "skip" && this._insideLeaving(el))
            ),
        )
      : [];
  }

  findElements(
    target: string,
    writes = false,
    admit?: (el: Element) => boolean,
    names: NamesRead = "line",
    leaving: LeavingRead = "skip",
  ): Element[] {
    const [name, instance] = target.split("#");
    const found: Element[] = [];
    const reads = (el: Element, read: LeavingRead) => read === "keep" || !this._insideLeaving(el);
    if (this._root && name) {
      const counted = instance ? "keep" : leaving;
      const elements = writes
        ? this.writeTargets(this.writeCandidates(name, names, counted), name, true, admit)
        : this.writeTargets(this.searchForAll(this._root, name, found).filter((el) => reads(el, counted)), name, false);
      if (instance) {
        const instanceIndex = Number(instance);
        if (Number.isInteger(instanceIndex) && instanceIndex >= 0) {
          const element = elements.at(instanceIndex);
          if (element && reads(element, leaving)) {
            return [element];
          }
        }
        return [];
      }
      return elements;
    }
    return found;
  }

  elementsCalled(name: string): Element[] {
    return this._root ? this.searchForAll(this._root, name).filter((el) => el.name === name) : [];
  }

  textElements(target: string, names: NamesRead = "line", leaving: LeavingRead = "skip"): Element[] {
    if (target.includes("#")) {
      return this.findElements(target, true, undefined, names, leaving);
    }
    const candidates = this.writeCandidates(target, names, leaving);
    const settled = candidates.some((el) => this.isNamed(el, target) && !this.limited(el));
    return candidates.filter((el) => this.isNamed(el, target) || (!settled && !holdsContent(el)));
  }

  placedElements(target: string, placeOf?: (target: string) => string | null | undefined): Element[] {
    if (!placeOf || !target.includes("#")) {
      return this.textElements(target, "all");
    }
    const place = placeOf(target);
    return place === undefined
      ? []
      : this.textElements(target.split("#")[0]!, "all").filter((el) => this.elementPath(el) === place);
  }

  lineTargets(target: string, line: LineLabels | undefined): Element[] {
    return target.includes("#")
      ? this.textElements(target).filter((el) => this.admits(el, line, target))
      : this.findElements(target, true, (el) => this.admits(el, line, target));
  }

  clearReach(
    target: string,
    reach: TextReasonRule["reach"],
    line: LineLabels | undefined,
    leaving: LeavingRead = "skip",
  ): Element[] {
    const elements = this.textElements(target, "line", leaving);
    if (reach === "name") {
      return elements;
    }
    if (reach === "line") {
      return elements.filter(
        (el) =>
          !this.limited(el) || this._clears.marks(el) || this.fits(el, line),
      );
    }
    return elements.filter(
      (el) =>
        (this._catalog.isMarked(this.elementPath(el) ?? "") || this._clears.marks(el)) === (reach === "marked") &&
        (reach === "marked" || this.isSlotElement(el)),
    );
  }

  protected writeTargets(
    matches: Element[],
    name: string,
    writes: boolean,
    admit?: (el: Element) => boolean,
  ): Element[] {
    if (!writes) {
      const elements = matches.filter((el) => !this._contentKinds.has(el));
      const yields = (root: Element) =>
        this._layoutRoots.has(root) && elements.some((el) => el !== root && this._layoutOf(el)?.element === root);
      const reached = matches.filter((el) => !yields(el));
      const own = reached.filter((el) => !this._contentKinds.has(el));
      const named = own.filter((el) => this.isNamed(el, name));
      const exact = named.length > 0 ? named : reached.filter((el) => this.isNamed(el, name));
      return exact.length > 0 ? exact : reached;
    }
    const pool = admit ? matches.filter(admit) : matches;
    const named = pool.filter((el) => this.isNamed(el, name));
    return named.length > 0 ? named : pool.filter((el) => !holdsContent(el));
  }

  searchForAll(
    parent: Element,
    target: string,
    found: Element[] = [],
  ): Element[] {
    if (!parent) {
      return found;
    }
    if (this._searchesRevision !== this._revision) {
      this._searchesRevision = this._revision;
      this._searches.clear();
    }
    let byTarget = this._searches.get(parent);
    if (!byTarget) {
      byTarget = new Map();
      this._searches.set(parent, byTarget);
    }
    let matches = byTarget.get(target);
    if (!matches) {
      matches = this.walkForAll(parent, target, []);
      byTarget.set(target, matches);
    }
    found.push(...matches);
    return found;
  }

  protected walkForAll(
    parent: Element,
    target: string,
    found: Element[],
  ): Element[] {
    found.push(...parent.findChildren(target, (child) => this.answersTo(child, target)));
    for (const child of parent.children) {
      this.walkForAll(child, target, found);
    }
    return found;
  }
}

export function madeWithin(element: Element | null | undefined, ancestor: Element): boolean {
  for (let at = element; at; at = at.parent) {
    if (at === ancestor) {
      return true;
    }
  }
  return false;
}

export function isWithin(element: Element, ancestor: Element): boolean {
  for (let node = element; node !== ancestor; ) {
    const parent = node.parent;
    if (!parent || !parent.children.includes(node)) {
      return false;
    }
    node = parent;
  }
  return true;
}
