import { componentBody, isCast, isStream } from "@impower/sparkdown/src/compiler/syntax";
import type {
  BodyNode,
  ComponentNode,
  ElementNode,
  ForNode,
  IfNode,
  MatchNode,
  SlotNode,
} from "@impower/sparkdown/src/compiler/types";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import { Element } from "../classes/helpers/Element";
import type { StandingPlace } from "../compose/Presence";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import { callBase } from "../inspect/LayoutCatalog";
import type { ElementTree } from "../tree/ElementTree";
import { isPlainRichText, type RichTextSegment } from "../utils/parseRichText";
import { branchChildren, keyForEntry, type ControlFlow } from "./ControlFlow";
import type { PropResolver } from "./PropResolver";
import {
  anchorFor,
  buildSlotMap,
  collectNodes,
  isLive,
  makeScope,
  regionsIn,
  type ComponentRegion,
  type CondRegion,
  type ForIteration,
  type ForRegion,
  type ReactiveGroup,
  type ReactiveRegion,
  type ReactiveScope,
  type SlotRegion,
} from "./reactiveRegions";
import type { ReactiveTreePort } from "./ReactiveTreePort";
import { RegionLifetimes } from "./RegionLifetimes";
import { imageKey, type SparkleDomRenderer } from "./SparkleDomRenderer";
import { depsOf, noDeps, type ReactiveDeps, type ReactiveEnv } from "./storyValues";
import type { VmBindingRuntime } from "./VmBindingRuntime";

const keepOnly = <T>(items: T[], keeps: (item: T) => boolean): void => {
  const kept = items.filter(keeps);
  if (kept.length < items.length) {
    items.splice(0, items.length, ...kept);
  }
};

const ELSE = Symbol("else");

export class ReactiveTreeReconciler {
  protected readonly _regions = new RegionLifetimes<Element, ReactiveRegion>((region) => this.releaseRegion(region));

  protected readonly _departed = new WeakSet<Element>();

  protected _departures = 0;

  protected _refreshAll = false;

  protected _refreshing = false;

  constructor(
    protected readonly _bindings: VmBindingRuntime,
    protected readonly _props: PropResolver,
    protected readonly _flow: ControlFlow,
    protected readonly _dom: Pick<
      SparkleDomRenderer<ReactiveScope>,
      "computeFillPercentage" | "mountElement" | "mountRichTextSegments"
    >,
    protected readonly _timeline: Pick<PresenceTimeline, "arrive" | "arrivesInGroup" | "comesBack" | "dropHeldBack" | "leavesAtOnce" | "moving" | "retireElement" | "styled">,
    protected readonly _tree: Pick<ElementTree, "relimit" | "screenEdits">,
    protected readonly _port: ReactiveTreePort,
  ) {}

  get refreshing(): boolean {
    return this._refreshing;
  }

  get refreshesAll(): boolean {
    return this._refreshAll;
  }

  refreshAllNext(): void {
    this._refreshAll = true;
  }

  refresh(visit: (refreshScope: (scope: ReactiveScope) => void) => void): void {
    const changes = depsOf(this._bindings.takeChanges());
    this._refreshing = true;
    try {
      visit((scope) => this.refreshScope(scope, changes));
    } finally {
      this._refreshing = false;
      this._refreshAll = false;
    }
  }

  elementsGone(elements: Iterable<Element>): void {
    this._departures += 1;
    for (const element of elements) {
      this._departed.add(element);
      this._regions.ownerGone(element);
    }
  }

  appendSlot(parent: Element, scope: ReactiveScope, group: ReactiveGroup): SlotRegion {
    const region: SlotRegion = {
      kind: "slot",
      parent,
      content: [],
      siblings: group,
    };
    group.push({ region });
    scope.regions.push(region);
    this._regions.place(region);
    return region;
  }

  mountChildren(
    parent: Element,
    children: BodyNode[],
    scope: ReactiveScope,
    before: Element | null,
    owner?: ReactiveRegion,
  ): ReactiveGroup {
    const group: ReactiveGroup = [];
    for (const child of children) {
      const created = this.mountNode(parent, child, scope, before);
      if (created instanceof Element) {
        group.push({ el: created });
      } else if (created) {
        created.siblings = group;
        created.owner = owner;
        group.push({ region: created });
      }
    }
    return group;
  }

  protected mountNode(
    parent: Element,
    node: BodyNode,
    scope: ReactiveScope,
    before: Element | null,
  ): Element | ReactiveRegion | undefined {
    if (node.kind === "element") {
      if (isStream(node)) {
        return this._port.mountStream(parent, node, scope, before);
      }
      if (isCast(node)) {
        return this._port.mountCast(parent, node, scope, before);
      }
      if (ownEntry(this._port.program()?.sparkle?.components, node.tag)) {
        return this.mountComponent(parent, node, scope, before);
      }
      return this._dom.mountElement(parent, node, scope, before);
    }
    if (node.kind === "if" || node.kind === "match") {
      return this.mountCondRegion(parent, node, scope, before);
    }
    if (node.kind === "for") {
      return this.mountForRegion(parent, node, scope, before);
    }
    if (node.kind === "slot") {
      return this.mountSlot(parent, node, scope, before);
    }
    return undefined;
  }

  protected mountCondRegion(
    parent: Element,
    node: IfNode | MatchNode,
    scope: ReactiveScope,
    before: Element | null,
  ): CondRegion {
    const region: CondRegion = {
      kind: "cond",
      parent,
      node,
      active: -2,
      scope: makeScope(scope.env, scope),
      deps: noDeps(),
      siblings: [],
      content: [],
    };
    scope.regions.push(region);
    this._regions.place(region);
    this.activateBranch(region, before);
    return region;
  }

  protected activateBranch(region: CondRegion, before: Element | null): void {
    const { value: selected, deps } = this._bindings.tracked(() =>
      this._flow.selectBranch(region.node, region.scope.env),
    );
    region.deps = deps;
    region.active = selected;
    const children = branchChildren(region.node, selected);
    region.content = this.mountChildren(
      region.parent,
      children,
      region.scope,
      before,
      region,
    );
  }

  protected mountForRegion(
    parent: Element,
    node: ForNode,
    scope: ReactiveScope,
    before: Element | null,
  ): ForRegion {
    const region: ForRegion = {
      kind: "for",
      parent,
      node,
      iterations: [],
      siblings: [],
      slots: scope.slots,
      ...(scope.base !== undefined ? { base: scope.base } : {}),
      ...(scope.place ? { place: scope.place } : {}),
      ...(scope.labels ? { labels: scope.labels } : {}),
    };
    scope.regions.push(region);
    this._regions.place(region);
    this.populateFor(region, scope.env, before);
    return region;
  }

  protected populateFor(
    region: ForRegion,
    parentEnv: ReactiveEnv,
    before: Element | null,
  ): void {
    const entries = this._flow.forEntries(region.node, parentEnv);
    if (entries.length === 0) {
      this.mountForElse(region, parentEnv, before);
      return;
    }
    this._bindings.refs.whileHolding(entries.flat(), () => {
      const passes = this._port.loopPasses(region.node, parentEnv, entries);
      for (const [index, [entryKey, value]] of entries.entries()) {
        region.iterations.push(this.mountIteration(region, parentEnv, entryKey, value, passes[index]!, before));
      }
    });
  }

  protected mountForElse(
    region: ForRegion,
    parentEnv: ReactiveEnv,
    before: Element | null,
  ): void {
    const elseChildren = region.node.else;
    if (!elseChildren || elseChildren.length === 0) {
      return;
    }
    region.elseScope = makeScope(parentEnv, region);
    region.elseContent = this.mountChildren(
      region.parent,
      elseChildren,
      region.elseScope,
      before,
      region,
    );
  }

  protected mountIteration(
    region: ForRegion,
    parentEnv: ReactiveEnv,
    entryKey: unknown,
    value: unknown,
    pass: string,
    before: Element | null,
  ): ForIteration {
    const env: ReactiveEnv = { ...parentEnv };
    this._flow.bindLoopVars(region.node.bindings, env, entryKey, value);
    const scope = makeScope(env, { ...region, place: { outer: region.place, pass } });
    const content = this.mountChildren(
      region.parent,
      region.node.children,
      scope,
      before,
      region,
    );
    return {
      key: keyForEntry(region.node, entryKey, value),
      scope,
      content,
    };
  }

  protected mountComponent(
    parent: Element,
    node: ElementNode,
    callerScope: ReactiveScope,
    before: Element | null,
  ): ComponentRegion | undefined {
    const comp = ownEntry(this._port.program()?.sparkle?.components, node.tag) as
      | ComponentNode
      | undefined;
    if (!comp) {
      return undefined;
    }
    const env: ReactiveEnv = {};
    this._flow.applyComponentParams(comp, node, callerScope.env, env);
    const call = this._port.nodePath(node);
    const scope = makeScope(env, {
      slots: buildSlotMap(node, callerScope),
      base: callerScope.base !== undefined && call !== undefined ? callBase(callerScope.base, call, comp.name) : undefined,
      place: { outer: callerScope.place, call: node },
      labels: callerScope.labels,
    });
    const region: ComponentRegion = {
      kind: "component",
      parent,
      node,
      comp,
      scope,
      content: [],
      siblings: [],
    };
    callerScope.regions.push(region);
    this._regions.place(region);
    region.content = this.mountChildren(
      parent,
      componentBody(comp, node),
      scope,
      before,
      region,
    );
    return region;
  }

  protected mountSlot(
    parent: Element,
    node: SlotNode,
    scope: ReactiveScope,
    before: Element | null,
  ): SlotRegion {
    const region: SlotRegion = {
      kind: "slot",
      parent,
      content: [],
      siblings: [],
    };
    scope.regions.push(region);
    this._regions.place(region);
    const slot = scope.slots?.get(node.name ?? "");
    slot?.host?.(region, node);
    if (slot) {
      region.content = this.mountChildren(
        parent,
        slot.children,
        this.slotScope(slot.scope, scope),
        before,
        region,
      );
    }
    return region;
  }

  protected slotScope(from: ReactiveScope, within: ReactiveScope): ReactiveScope {
    const labels = within.labels ?? from.labels;
    const place = this._port.slotPlace(from.place, within.place);
    return labels === from.labels && place === from.place ? from : { ...from, labels, place };
  }

  protected sweepScope(scope: ReactiveScope): void {
    if (scope.swept === this._departures) {
      return;
    }
    scope.swept = this._departures;
    const { texts, attrs, styles, sliderFills, images, streams, casts } = scope;
    for (const entries of [texts, attrs, styles, sliderFills, images, streams, casts]) {
      keepOnly(entries as { element: Element }[], ({ element }) => !this._departed.has(element));
    }
    keepOnly(scope.regions, isLive);
  }

  protected refreshScope(scope: ReactiveScope, changes: ReactiveDeps): void {
    this.sweepScope(scope);
    const envScope = this.scopeHasEnv(scope);
    this.refreshElements(scope, changes, envScope);
    this.refreshEntries(scope, changes);
    for (const region of scope.regions) {
      if (region.ended) {
        continue;
      }
      if (region.kind === "for") {
        this.refreshForRegion(region, scope.env, changes);
      } else if (region.kind === "component") {
        this.refreshComponentRegion(region, scope.env, changes);
      } else if (region.kind === "cond") {
        this.refreshCondRegion(region, changes, envScope);
      }
    }
  }

  protected refreshElements(scope: ReactiveScope, changes: ReactiveDeps, envScope: boolean): void {
    for (const entry of scope.texts) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { text, segments, deps } = this._props.resolveContentTracked(
          entry.content,
          scope.env,
        );
        entry.deps = deps;
        if (this._refreshAll || text !== entry.last) {
          entry.last = text;
          this.renderRichText(entry.element, segments);
        }
      }
    }
    for (const entry of scope.attrs) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { value: resolved, deps } = this._bindings.tracked(() =>
          this._props.resolveShown(entry.propValue, scope.env),
        );
        entry.deps = deps;
        const next = this._props.propToAttr(resolved, entry.boolean);
        if (this._refreshAll || next !== entry.last) {
          entry.last = next;
          this._tree.relimit(entry.element, entry.prop, next);
          this._port.updateElement(entry.element, {
            attributes: { [entry.prop]: next },
          });
        }
      }
    }
    for (const entry of scope.styles) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { value: next, deps } = this._bindings.tracked(() =>
          this._props.resolveStyle(entry.prop, entry.propValue, scope.env),
        );
        entry.deps = deps;
        if (this._refreshAll || next !== entry.last) {
          entry.last = next;
          this._port.updateElement(entry.element, {
            style: { [entry.prop]: next },
          });
        }
      }
    }
    for (const entry of scope.sliderFills) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { value: pct, deps } = this._bindings.tracked(() =>
          this._dom.computeFillPercentage(
            entry.value,
            entry.min,
            entry.max,
            scope.env,
          ),
        );
        entry.deps = deps;
        if (this._refreshAll || pct !== entry.last) {
          entry.last = pct;
          this._port.updateElement(entry.element, {
            style: { "--_fill-percentage": pct },
          });
        }
      }
    }
    for (const entry of scope.images) {
      if (envScope || this.depsChanged(entry.deps, changes)) {
        const { value: image, deps } = this._bindings.tracked(() =>
          this._props.resolveImage(entry.source, scope.env),
        );
        entry.deps = deps;
        const next = imageKey(image);
        if (this._refreshAll || next !== entry.last) {
          entry.last = next;
          this._port.updateImage(entry.element, image);
        }
      }
    }
  }

  protected refreshEntries(scope: ReactiveScope, changes: ReactiveDeps): void {
    for (const stream of scope.streams) {
      for (const entry of stream.entries) {
        this.refreshScope(entry.scope, changes);
      }
    }
    for (const cast of scope.casts) {
      for (const [id, view] of cast.views) {
        const edits = this._tree.screenEdits;
        this.refreshScope(view.scope, changes);
        if (this._tree.screenEdits !== edits) {
          this._port.rewriteCast(cast, id, view);
        }
      }
    }
  }

  protected renderRichText(el: Element, runs: RichTextSegment[]): void {
    for (const child of [...el.children]) {
      this._port.destroyElement(child);
    }
    if (isPlainRichText(runs)) {
      this._port.updateElement(el, { content: { text: runs[0]?.text ?? "" } });
      return;
    }
    this._port.updateElement(el, { content: { text: "" } });
    this._dom.mountRichTextSegments(el, runs);
  }

  protected refreshComponentRegion(
    region: ComponentRegion,
    callerEnv: ReactiveEnv,
    changes: ReactiveDeps,
  ): void {
    this._flow.applyComponentParams(region.comp, region.node, callerEnv, region.scope.env);
    this.refreshScope(region.scope, changes);
  }

  protected refreshCondRegion(
    region: CondRegion,
    changes: ReactiveDeps,
    envScope: boolean,
  ): void {
    if (envScope || this.depsChanged(region.deps, changes)) {
      const { value: next, deps } = this._bindings.tracked(() =>
        this._flow.selectBranch(region.node, region.scope.env),
      );
      region.deps = deps;
      if (next !== region.active) {
        this.removeGroup(region.content, false, undefined, { owner: region, key: region.active });
        region.scope = makeScope(region.scope.env, region.scope);
        region.active = next;
        region.content = this.mountChildren(
          region.parent,
          branchChildren(region.node, next),
          region.scope,
          anchorFor(region),
          region,
        );
        this.arriveGroup(region.content, { owner: region, key: next });
        return;
      }
    }
    this.refreshScope(region.scope, changes);
  }

  protected refreshForRegion(
    region: ForRegion,
    parentEnv: ReactiveEnv,
    changes: ReactiveDeps,
  ): void {
    const entries = this._flow.forEntries(region.node, parentEnv);

    if (entries.length === 0) {
      for (const it of region.iterations) {
        this.destroyIteration(region, it);
      }
      region.iterations = [];
      if (region.elseScope) {
        this.refreshScope(region.elseScope, changes);
      } else {
        this.mountForElse(region, parentEnv, anchorFor(region));
        this.arriveGroup(region.elseContent ?? [], { owner: region, key: ELSE });
      }
      return;
    }

    if (region.elseScope && region.elseContent) {
      this.removeGroup(region.elseContent, false, undefined, { owner: region, key: ELSE });
      region.elseScope = undefined;
      region.elseContent = undefined;
    }

    const oldByKey = new Map<unknown, ForIteration[]>();
    for (const it of region.iterations) {
      const q = oldByKey.get(it.key);
      if (q) {
        q.push(it);
      } else {
        oldByKey.set(it.key, [it]);
      }
    }

    const next: ForIteration[] = [];
    this._bindings.refs.whileHolding(entries.flat(), () => {
      const passes = this._port.loopPasses(region.node, parentEnv, entries);
      for (const [index, [entryKey, value]] of entries.entries()) {
        const key = keyForEntry(region.node, entryKey, value);
        const q = oldByKey.get(key);
        const reused = q && q.length > 0 ? q.shift() : undefined;
        if (reused) {
          for (const key of Object.keys(parentEnv)) {
            setOwnEntry(reused.scope.env, key, parentEnv[key]);
          }
          this._flow.bindLoopVars(
            region.node.bindings,
            reused.scope.env,
            entryKey,
            value,
          );
          reused.scope.place!.pass = passes[index]!;
          this.refreshScope(reused.scope, changes);
          next.push(reused);
        } else {
          const iteration = this.mountIteration(
            region,
            parentEnv,
            entryKey,
            value,
            passes[index]!,
            anchorFor(region),
          );
          this.arriveGroup(iteration.content, { owner: region, key: iteration.key });
          next.push(iteration);
        }
      }
    });

    for (const q of oldByKey.values()) {
      for (const it of q) {
        this.destroyIteration(region, it);
      }
    }

    let anchor = anchorFor(region);
    for (let i = next.length - 1; i >= 0; i -= 1) {
      const run = collectNodes(next[i]!.content);
      for (let j = run.length - 1; j >= 0; j -= 1) {
        this._port.moveElement(run[j]!, anchor);
        anchor = run[j]!;
      }
    }

    region.iterations = next;
  }

  protected depsChanged(deps: ReactiveDeps, changes: ReactiveDeps): boolean {
    if (this._refreshAll) {
      return true;
    }
    for (const g of deps.globals) {
      if (changes.globals.has(g)) {
        return true;
      }
    }
    for (const t of deps.tables) {
      if (changes.tables.has(t)) {
        return true;
      }
    }
    return false;
  }

  protected scopeHasEnv(scope: ReactiveScope): boolean {
    for (const _ in scope.env) {
      return true;
    }
    return false;
  }

  protected destroyIteration(region: ForRegion, it: ForIteration): void {
    this.removeGroup(it.content, false, () => this._bindings.refs.releaseScope(it.scope.env), { owner: region, key: it.key });
  }

  protected releaseRegion(region: ReactiveRegion): void {
    if (region.kind === "component") {
      this._bindings.refs.releaseScope(region.scope.env);
    } else if (region.kind === "for") {
      for (const { scope } of region.iterations) {
        this._bindings.refs.releaseScope(scope.env);
      }
    }
  }

  destroyGroup(group: ReactiveGroup): void {
    for (const root of collectNodes(group)) {
      this._port.destroyElement(root);
    }
    this._regions.end(regionsIn(group));
  }

  protected stopWithin(root: Element): void {
    this._departed.add(root);
    this._regions.stopIn(root);
    for (const child of root.children) {
      this.stopWithin(child);
    }
  }

  endRegionsWithin(root: Element): void {
    this._regions.ownerGone(root);
    for (const child of root.children) {
      this.endRegionsWithin(child);
    }
  }

  removeGroup(group: ReactiveGroup, swaps = false, gone: () => void = () => {}, place?: StandingPlace): Element[] {
    const roots = collectNodes(group);
    const { _timeline: timeline } = this;
    if (timeline.dropHeldBack(roots) || !timeline.moving() || !timeline.styled("hide", roots) || timeline.leavesAtOnce(roots)) {
      this.destroyGroup(group);
      gone();
      return [];
    }
    const regions = regionsIn(group);
    regions.forEach((region) => this._regions.stop(region));
    this._departures += 1;
    roots.forEach((root) => this.stopWithin(root));
    this._regions.onceGone(roots, () => {
      this._regions.end(regions);
      gone();
    });
    for (const el of roots) {
      this._timeline.retireElement(el, swaps, place);
    }
    return roots;
  }

  protected arriveGroup(group: ReactiveGroup, place: StandingPlace): void {
    const roots = collectNodes(group);
    const byStyle = this._timeline.moving() && this._timeline.styled("show", roots);
    this._timeline.arrivesInGroup(roots);
    this._timeline.comesBack(place, roots, byStyle);
    if (byStyle) {
      this._timeline.arrive(roots);
    }
    this._port.rewriteRemounted(roots);
  }
}
