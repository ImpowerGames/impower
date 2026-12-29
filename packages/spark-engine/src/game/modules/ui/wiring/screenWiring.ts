import { GameScreens } from "../channels/GameScreens";
import { PAGE_COLUMN } from "../channels/PageChannel";
import { ShowingClaims } from "../compose/ShowingClaims";
import { ClosedLayouts } from "../navigation/ClosedLayouts";
import { LayoutMounts } from "../navigation/LayoutMounts";
import { LayoutNavigator } from "../navigation/LayoutNavigator";
import { ScreenLayouts } from "../navigation/ScreenLayouts";
import { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import { DisplayTargetMarks } from "../tree/DisplayTargetMarks";
import { ElementEvents } from "../tree/ElementEvents";
import { RootElements } from "../tree/RootElements";
import { ScreenElements } from "../tree/ScreenElements";
import type { UICollaborators, UIHost } from "./UICollaborators";

export const wireReconciler = ({ game }: UIHost, ui: UICollaborators): void => {
  ui.reconciler = new ReactiveTreeReconciler(ui.bindings, ui.props, ui.flow, ui.dom, ui.timeline, ui.elementTree, {
    program: () => game().program,
    nodePath: (node) => ui.catalog.nodePath(node),
    loopPasses: (node, env, entries) => ui.clears.loopPasses(node, env, entries),
    slotPlace: (outer, within) => ui.clears.slotPlace(outer, within),
    mountStream: (parent, node, scope, before) => ui.templatedMounts.mountStream(parent, node, scope, before),
    mountCast: (parent, node, scope, before) => ui.templatedMounts.mountCast(parent, node, scope, before),
    updateElement: (element, state) => ui.elements.restyleElement(element, state),
    moveElement: (element, before) => ui.elements.moveElement(element, before),
    destroyElement: (element) => ui.elements.destroyElement(element),
    rewriteCast: (cast, id, view) => ui.casts.rewrite(cast, id, view),
    rewriteRemounted: (roots) => ui.restorer.rewriteRemounted(roots),
  });
  ui.mounts = new LayoutMounts(ui.layouts, ui.catalog, ui.reconciler, ui.timeline, {
    sparkle: () => game().program?.sparkle,
    layoutsElement: () => ui.roots.getOrCreateRootLayoutElement(),
    createElement: (parent, state, before) => ui.elements.createElement(parent, state, before),
    updateElement: (element, state) => ui.elements.updateElement(element, state),
    destroyElement: (element) => ui.elements.destroyElement(element),
    hideUnwritten: (root) => ui.unwrittenTargets.hideIn(root),
    rewriteRemounted: (roots) => ui.restorer.rewriteRemounted(roots),
    noteLayoutRoot: (root, lineName) => ui.elementTree.noteLayoutRoot(root, lineName),
    layoutMounted: (root) => {
      if (ui.elementTree.searchForAll(root, PAGE_COLUMN).length > 0) {
        ui.page.mounted();
      }
    },
  });
};

export const wireNavigator = (host: UIHost, ui: UICollaborators): void => {
  const { game, context } = host;
  ui.navigator = new LayoutNavigator(
    ui.layouts,
    ui.mounts,
    ui.catalog.tree,
    {
      bindings: ui.bindings,
      composer: ui.composer,
      motions: ui.motions,
      timeline: ui.timeline,
      styleImages: ui.styleImages,
      elements: ui.elementTree,
    },
    {
      context,
      sparkle: () => game().program?.sparkle,
      assets: () => game().module.assets,
      replaying: () => game().replaying,
      reactive: () => host.reactive(),
      loading: () => ui.gameScreens.loading,
      epoch: () => game().connection.epoch,
      superseded: (epoch) => host.superseded(epoch),
      open: () => ui.openShowings.open(),
      recordOpen: (instructions) => {
        ui.openShowings.note(instructions);
        ui.lineTexts.prune();
      },
      toggle: (name, shown) => ui.screenLayouts.toggle([name], shown),
      updateElement: (element, state) => ui.elements.updateElement(element, state),
      updateElementUncounted: (element, state) => ui.elements.updateElementUncounted(element, state),
      destroyElement: (element) => ui.elements.destroyElement(element),
      hideUnwritten: (root) => ui.unwrittenTargets.hideIn(root),
      reveal: () => ui.roots.reveal(),
      live: (element) => ui.timeline.live(element),
      restoreIn: (root) => ui.restorer.restoreIn(root),
      joinBeforeClose: (showing, instant) => ui.streams.joinBeforeClose(showing, instant),
      scopesMounted: (showing) => ui.scopes.mounted(showing),
      warn: (message) => game().log(message, "warning"),
    },
  );
  ui.gameScreens = new GameScreens(
    { bindings: ui.bindings, layouts: ui.layouts, navigator: ui.navigator },
    {
      context,
      loadingConfig: () => game().module.assets?.config,
      refreshLayouts: () => ui.screenLayouts.refresh(),
    },
  );
};

export const wireElements = (host: UIHost, ui: UICollaborators): void => {
  const { game, context } = host;
  ui.showing = new ShowingClaims(
    {
      store: ui.stateStore,
      catalog: ui.catalog,
      layouts: ui.layouts,
      navigator: ui.navigator,
      tree: ui.elementTree,
      timeline: ui.timeline,
      styleImages: ui.styleImages,
    },
    ui.savedContent,
  );
  ui.displayTargets = new DisplayTargetMarks(ui.elementTree, ui.composer, {
    replaying: () => game().replaying,
    breakpoints: () => host.breakpoints(),
  });
  ui.elements = new ScreenElements(
    {
      store: ui.stateStore,
      tree: ui.elementTree,
      pictures: ui.pictures,
      styleImages: ui.styleImages,
      composer: ui.composer,
      timeline: ui.timeline,
      reconciler: ui.reconciler,
      showing: ui.showing,
      displayTargets: ui.displayTargets,
    },
    {
      breakpoints: () => host.breakpoints(),
      restored: () => ui.screenStanding.restored,
    },
  );
  ui.roots = new RootElements(ui.elementTree, ui.elements, {
    context,
    styleOrigins: () => game().styleOrigins,
  });
  ui.events = new ElementEvents(ui.elementTree, ui.elements, ui.composer, {
    handle: (respond) => {
      ui.scopes.across(() => game().inOrder(respond));
      ui.screenLayouts.refresh();
    },
  });
};

export const wireLayouts = (host: UIHost, ui: UICollaborators): void => {
  const { game, context } = host;
  ui.closedLayouts = new ClosedLayouts(
    { store: ui.stateStore, catalog: ui.catalog, tree: ui.elementTree, showings: ui.openShowings },
    {
      sparkle: () => game().program?.sparkle,
      simulating: () => host.simulating(),
      clearTexts: (reason, targets) => void ui.text.change(reason, targets),
      forgetPictures: (gone, emptied) => ui.image.forget(gone, emptied),
    },
  );
  ui.screenLayouts = new ScreenLayouts(
    {
      store: ui.stateStore,
      catalog: ui.catalog,
      layouts: ui.layouts,
      showings: ui.openShowings,
      mounts: ui.mounts,
      navigator: ui.navigator,
      build: ui.screenBuild,
      bindings: ui.bindings,
      reconciler: ui.reconciler,
      composer: ui.composer,
    },
    {
      sparkle: () => game().program?.sparkle,
      context,
      replaying: () => game().replaying,
      reactive: () => host.reactive(),
      routed: () => ui.sweep.routed,
      layoutsElement: () => ui.roots.getOrCreateRootLayoutElement(),
      updateElement: (element, state) => ui.elements.updateElement(element, state),
      hideUnwritten: (root) => ui.unwrittenTargets.hideIn(root),
      holdRooms: () => ui.streams.hold(),
      reveal: () => ui.roots.reveal(),
      restoreContent: () => ui.restorer.restoreAll(),
    },
  );
};
