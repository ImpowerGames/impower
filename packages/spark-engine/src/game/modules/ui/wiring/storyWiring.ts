import type { EventMap } from "../../../core/types/EventMap";
import { LayoutCatalog } from "../inspect/LayoutCatalog";
import { UndeclaredTargets } from "../inspect/UndeclaredTargets";
import { MorphCoordinator } from "../media/MorphCoordinator";
import { PictureResolver } from "../media/PictureResolver";
import { ThemeSettings } from "../media/ThemeSettings";
import { LineClaims } from "../navigation/LineClaims";
import { MountedLayouts } from "../navigation/MountedLayouts";
import { OpenShowings } from "../navigation/OpenShowings";
import { ReplayedBranches } from "../navigation/ReplayedBranches";
import { ControlFlow } from "../reactive/ControlFlow";
import { PropResolver } from "../reactive/PropResolver";
import { ScreenBuild } from "../reactive/ScreenBuild";
import { SlotCallers } from "../reactive/SlotCallers";
import { SparkleDomRenderer } from "../reactive/SparkleDomRenderer";
import { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import { UIStateStore } from "../state/UIStateStore";
import { ElementTree } from "../tree/ElementTree";
import { diagnosticsAtBinding } from "../utils/diagnosticsAtBinding";
import { LiveClears } from "../utils/liveClears";
import { ShownClears } from "../utils/ShownClears";
import { LiveStreamSettings } from "../utils/liveStreamSettings";
import type { BranchReads } from "../utils/standingBranches";
import { streamKey } from "../utils/streamTemplate";
import { TemplatedScopes } from "../utils/templatedScopes";
import type { UICollaborators, UIHost } from "./UICollaborators";

export const wireVmReads = ({ game, context }: UIHost, ui: UICollaborators): void => {
  ui.layouts = new MountedLayouts();
  ui.pictures = new PictureResolver({
    context,
    morphs: () => game().program?.morphs,
    noteSources: (name, srcs) => ui.screenBuild.noteSources(name, srcs),
  });
  ui.morphs = new MorphCoordinator(ui.pictures, {
    context,
    morphs: () => game().program?.morphs,
    emit: (message) => void game().connection.emit(message),
    warn: (message) => game().log(message, "warning"),
  });
  ui.themeSettings = new ThemeSettings({
    settings: () => context()?.config?.ui as Record<string, unknown> | undefined,
    warn: (message) => game().log(message, "warning"),
  });
  ui.bindings = new VmBindingRuntime({
    vm: () => game().vm,
    tree: () => ui.screenBuild.reads,
    building: () => ui.screenBuild.building,
    noteCall: (record) => game().noteCall(record),
    diagnosticsAt: (record, binding) => diagnosticsAtBinding(record, game().program.chunks, binding),
    report: (message) => game().reportDiagnostics([{ severity: "error", message, address: null }]),
    reported: () => game().runtimeErrorsReported,
  });
  ui.screenBuild = new ScreenBuild(ui.bindings, ui.pictures, {
    program: () => game().program,
    declarations: () => game().declarationsRun,
  });
  ui.props = new PropResolver(ui.bindings, (name) => ui.pictures.getBackgroundImageFromPicture(name));
  ui.flow = new ControlFlow(ui.bindings, ui.props);
};

export const wireDeclarations = ({ game, context }: UIHost, ui: UICollaborators): void => {
  ui.dom = new SparkleDomRenderer(ui.bindings, ui.props, {
    createElement: (parent, state, before) => ui.elements.createElement(parent, state, before),
    updateElement: (element, state) => ui.elements.updateElement(element, state),
    createImage: (parent, images, property) => ui.elements.createImage(parent, images, property),
    mountChildren: (parent, children, scope) => ui.reconciler.mountChildren(parent, children, scope, null),
    listen: (element, event, respond) => ui.events.listen(element, event as keyof EventMap, respond),
    created: (element, node, scope, { labels, style, attributes }) => {
      ui.elementTree.limit(element, labels);
      ui.elementTree.noteNames(element, node);
      ui.elements.clearEntryUpdates(element, style, attributes);
      ui.clears.mount(element, node, scope.place, scope.base ?? "");
      ui.swaps.note(element, node, scope.env);
    },
    mounted: (element, node, scope) => ui.elementTree.notePath(element, node, scope.base),
  });
  ui.catalog = new LayoutCatalog({
    sparkle: () => game().program?.sparkle,
    context,
  });
  ui.undeclaredTargets = new UndeclaredTargets({
    sparkle: () => game().program?.sparkle,
    warn: (message) => game().warn(message, ui.lineTexts.source),
  });
};

const branchReads = ({ bindings, flow }: UICollaborators): BranchReads => ({
  quietly: (read) => bindings.quietly(read),
  tracked: (read) => bindings.tracked(read),
  bindParams: (component, call, caller, env) => flow.applyComponentParams(component, call, caller, env),
  selectBranch: (node, env) => flow.selectBranch(node, env),
  forEntries: (node, env) => flow.forEntries(node, env),
  bindLoop: (node, env, key, value) => flow.bindLoopVars(node.bindings, env, key, value),
  holdEntries: (entries) => bindings.refs.hold(entries.flat()),
  releaseEnv: (env) => bindings.refs.releaseScope(env),
});

export const wireScopes = ({ game, simulating }: UIHost, ui: UICollaborators): void => {
  const { bindings, props, flow } = ui;
  ui.scopes = new TemplatedScopes({
    sparkle: () => game().program?.sparkle,
    moved: (layout) => ui.screenLayouts.moved(layout),
    showingOf: (name) => ui.openShowings.showingOf(name),
    waiting: () => game().module.interpreter.queuedBeats,
    tracking: () => Boolean(ui.screenBuild.building) || bindings.tracking,
    resolve: (prop, env) => bindings.passingNil(() => props.resolveProp(prop, env)),
    text: (value) => props.textOf(value),
    quietly: (read) => bindings.quietly(read),
    trapped: (read) => bindings.trapped(read),
    sparing: (spares, read) => bindings.sparing(spares, read),
    tracked: (read) => bindings.tracked(read),
    vm: () => bindings,
    bindParams: (component, call, caller, env) => flow.applyComponentParams(component, call, caller, env),
    selectBranch: (node, env) => flow.selectBranch(node, env),
    forEntries: (node, env) => flow.forEntries(node, env),
    bindLoop: (node, env, key, value) => flow.bindLoopVars(node.bindings, env, key, value),
    holdEntries: (entries) => bindings.refs.hold(entries.flat()),
    releaseEnv: (env) => bindings.refs.releaseScope(env),
    updateClears: (line, changed) => ui.clears.update(line, changed),
    loopPasses: (node, env, entries) => ui.clears.loopPasses(node, env, entries),
    nodePath: (node) => ui.catalog.nodePath(node),
  });
  ui.clears = new LiveClears({
    game,
    state: () => ui.stateStore.state,
    forEntries: (node, env) => flow.forEntries(node, env),
    catalog: () => ui.catalog,
    scopes: () => ui.scopes,
    resolve: (prop, env) => bindings.passingNil(() => props.resolveProp(prop, env)),
    text: (value) => props.textOf(value),
    trapped: (read) => bindings.trapped(read),
    tracked: (read) => bindings.tracked(read),
    elementPath: (el) => ui.elementTree.elementPath(el),
    elements: (target) => ui.elementTree.textElements(target, "all", "keep"),
    mounted: () => !simulating(),
    layouts: () => ui.openShowings.reached,
  });
  ui.elementTree = new ElementTree(
    ui.catalog,
    ui.clears,
    (el) => ui.timeline.insideLeaving(el),
    (el) => ui.layouts.holding(el),
  );
  ui.streamSettings = new LiveStreamSettings({
    game,
    scopes: () => ui.scopes,
    trapped: (read) => bindings.trapped(read),
    envAt: (node, at) => ui.streams.scopeEnv(node, at),
    stackOf: ({ layout, index }) => ui.stateStore.state.streams?.[streamKey(layout, index)]?.stack,
  });
};

export const wireLayoutRecords = ({ game }: UIHost, ui: UICollaborators): void => {
  ui.stateStore = new UIStateStore();
  ui.shownClears = new ShownClears({
    state: () => ui.stateStore.state,
    catalog: () => ui.catalog,
    clears: () => ui.clears,
    picturePlace: (target) => ui.openShowings.picturePlace(target),
    openRoots: () => ui.openShowings.rootsIn(ui.openShowings.reached),
    watched: () => Boolean(game().program?.styleImages),
  });
  ui.openShowings = new OpenShowings({
    store: ui.stateStore,
    catalog: ui.catalog,
    layouts: ui.layouts,
    shownClears: ui.shownClears,
  });
  ui.replayedBranches = new ReplayedBranches(
    { store: ui.stateStore, showings: ui.openShowings, bindings: ui.bindings, reads: branchReads(ui) },
    () => game().program?.sparkle,
  );
  ui.lineClaims = new LineClaims(
    { showings: ui.openShowings, layouts: ui.layouts, scopes: ui.scopes, replayed: ui.replayedBranches },
    {
      sparkle: () => game().program?.sparkle,
      envOf: (showing, template) => ui.streams.envOf(showing, template),
    },
  );
  ui.slotCallers = new SlotCallers();
};
