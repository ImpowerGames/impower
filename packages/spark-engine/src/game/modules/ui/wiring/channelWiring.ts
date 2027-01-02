import { endsLinesIn } from "../../../core/classes/presenters/textLayouts";
import { BeatPlayback } from "../channels/BeatPlayback";
import { CastChannel } from "../channels/CastChannel";
import { CastRecorder } from "../channels/CastRecorder";
import { CutsceneScreen } from "../channels/CutsceneScreen";
import { Cutscenes } from "../channels/Cutscenes";
import { HeldRooms } from "../channels/HeldRooms";
import { ImageChannel } from "../channels/ImageChannel";
import { PageChannel } from "../channels/PageChannel";
import { StreamChannel } from "../channels/StreamChannel";
import { StreamEntryViews } from "../channels/StreamEntryViews";
import { StreamRecorder } from "../channels/StreamRecorder";
import { AttributesChannel, StyleChannel } from "../channels/TargetPatchChannels";
import { TargetVisibility } from "../channels/TargetVisibility";
import { TemplatedMounts } from "../channels/TemplatedMounts";
import { TextChannel } from "../channels/TextChannel";
import { WriteTargets } from "../channels/WriteTargets";
import { StandingElements } from "../compose/StandingElements";
import { timedPicture } from "../utils/lineAnimations";
import { textEffectsFor } from "../utils/textEffects";
import type { UICollaborators, UIHost } from "./UICollaborators";

export const wirePlayback = (host: UIHost, ui: UICollaborators): void => {
  const { game, context } = host;
  ui.playback = new BeatPlayback(ui.composer, ui.motions, {
    context,
    swaps: () => ui.swaps,
    emit: (message) => host.emit(message),
    emitSettled: (request) => host.emitSettled(request),
  });
  ui.cutsceneScreen = new CutsceneScreen({ bindings: ui.bindings, layouts: ui.layouts, navigator: ui.navigator, timeline: ui.timeline, tree: ui.elementTree });
  ui.cutscenes = new Cutscenes(ui.pictures, ui.playback, ui.cutsceneScreen, {
    context,
    nextTriggerId: () => host.nextTriggerId(),
    enableTrigger: (id) => host.enableTrigger(id),
    stopMusic: (over) => game().module.audio.stopChannel("music", undefined, over),
    closeHeldScreen: () => ui.composer.closeHeldScreen(),
    afterSent: (work) =>
      ui.composer.afterSent(() => {
        ui.composer.flush();
        work();
      }),
    emit: (message) => void host.emit(message),
    emitSettled: (request) => host.emitSettled(request),
  });
};

export const wireWords = (host: UIHost, ui: UICollaborators): void => {
  const { game, context, simulating } = host;
  ui.text = new TextChannel(ui.stateStore, ui.elementTree, ui.clears, ui.timeline, ui.motions, ui.composer, {
    simulating,
    storyLag: () => game().settledStoryLag(),
    textFor: (target, element) => ui.savedContent.textFor(target, element),
    emptyClear: (target, element) => ui.savedContent.emptyClear(target, element),
    lineHeld: (target, line, unmarked) => ui.lineTexts.held(target, line, unmarked),
    keepLineText: (target, keep) => ui.lineTexts.keep(target, keep),
    replaceLineText: (target) => ui.lineTexts.replace(target),
    holdsRoom: (element) => ui.heldRooms.holds(element),
    releaseRoom: (element) => ui.heldRooms.release(element),
    holdRooms: (settled) => ui.streams.hold(settled),
    noteHidden: (element, hidden) => ui.showing.noteHidden(element, hidden),
    updateElementUncounted: (element, state) => ui.elements.updateElementUncounted(element, state),
    textEffectsFor: (instructions) => textEffectsFor(context(), instructions),
    namesWriteElements: (target, elements) => ui.writeTargets.namesElements(target, elements),
    warnUndeclaredWriteTarget: (target) => ui.undeclaredTargets.warnOnce(target),
    emitSettled: (request) => host.emitSettled(request),
  });
  ui.page = new PageChannel(ui.stateStore, ui.elementTree, ui.motions, ui.composer, ui.text, {
    simulating,
    storyEnded: () => Boolean(game().ending),
    storyLag: () => game().settledStoryLag(),
    createElement: (parent, state) => ui.elements.createElement(parent, state),
    updateElement: (element, state) => ui.elements.updateElement(element, state),
    destroyElement: (element) => ui.elements.destroyElement(element),
    markHandler: (element) => ui.events.markHandler(element),
    noteWords: (element) => ui.showing.noteContent(element, true),
  });
};

export const wireImage = (host: UIHost, ui: UICollaborators): void => {
  const { context } = host;
  ui.standing = new StandingElements({
    styles: () => context()?.style as Record<string, unknown> | undefined,
    contentsOf: (element) => ui.timeline.contentsOf(element),
    shown: (element) => ui.showing.drawn(element),
    fades: (element) => ui.timeline.losesContent(element) || ui.timeline.fadesOut(element),
    holdsContent: (element) => ui.showing.holdsContent(element),
    created: (element) => ui.composer.newElements?.has(element) === true,
    waits: (element) => ui.timeline.waitsToArrive(element),
  });
  ui.image = new ImageChannel(
    {
      store: ui.stateStore,
      tree: ui.elementTree,
      catalog: ui.catalog,
      clears: ui.clears,
      pictures: ui.pictures,
      morphs: ui.morphs,
      styleImages: ui.styleImages,
      timeline: ui.timeline,
      standing: ui.standing,
      motions: ui.motions,
      composer: ui.composer,
    },
    {
      context,
      timedPicture: (event) => timedPicture(context(), event),
      showsMovieStill: () => ui.playback.showsMovieStill(),
      placedElements: (target, within) =>
        ui.elementTree.placedElements(target, within && ((indexed) => ui.openShowings.picturePlace(indexed))),
      picturePlace: (target) => ui.openShowings.picturePlace(target),
      pictureEmptied: (element, emptied) => ui.savedContent.pictureEmptied(element, emptied),
      withoutEmptiedLive: (target) => ui.savedContent.withoutEmptiedLive(target),
      holdsRoom: (element) => ui.heldRooms.holds(element),
      keptHidden: (element) => ui.showing.keptHidden(element),
      noteHidden: (element, hidden) => ui.showing.noteHidden(element, hidden),
      showsPicture: (target) => ui.showing.showsPicture(target),
      noteTaken: (elements) => ui.showing.noteTaken(elements),
      updateElementUncounted: (element, state) => ui.elements.updateElementUncounted(element, state),
      namesWriteElements: (target, elements) => ui.writeTargets.namesElements(target, elements),
      emitSettled: (request) => host.emitSettled(request),
      settled: (method, answer) => host.settled(method, answer),
    },
  );
};

export const wireStreams = (host: UIHost, ui: UICollaborators): void => {
  const { game, context, simulating } = host;
  ui.streamRecorder = new StreamRecorder(ui.stateStore, ui.page, ui.clears, ui.scopes, ui.streamSettings, {
    sparkle: () => game().program?.sparkle,
    context,
    mountedEnv: (key) => ui.streams.mountedScope(key)?.env,
    mountedCaller: (key) => ui.slotCallers.callerOf(ui.streams.mountedScope(key)?.slots),
    showingAt: (layout) => ui.openShowings.showingAt(layout),
    showingsAfter: (events) => ui.openShowings.lineShowingsAfter(events),
    showingsClosedBy: (events) => ui.openShowings.showingsClosedBy(events),
    endsLinesIn: (instructions, layout) => endsLinesIn(game(), instructions, layout),
  });
  ui.heldRooms = new HeldRooms(
    {
      recorder: ui.streamRecorder,
      layouts: ui.layouts,
      tree: ui.elementTree,
      timeline: ui.timeline,
      composer: ui.composer,
    },
    {
      simulating,
      partTargetLive: (element) => ui.timeline.live(element),
      noteHidden: (element, hidden) => ui.showing.noteHidden(element, hidden),
      updateElement: (element, state) => ui.elements.updateElement(element, state),
      textEffectsFor: (instructions) => textEffectsFor(context(), instructions),
      emitSettled: (request) => host.emitSettled(request),
    },
  );
  ui.streamViews = new StreamEntryViews(
    {
      recorder: ui.streamRecorder,
      layouts: ui.layouts,
      tree: ui.elementTree,
      reconciler: ui.reconciler,
      timeline: ui.timeline,
      motions: ui.motions,
      composer: ui.composer,
      image: ui.image,
    },
    {
      updateElement: (element, state) => ui.elements.restyleElement(element, state),
      updateElementUncounted: (element, state) => ui.elements.updateElementUncounted(element, state),
    },
  );
  ui.streams = new StreamChannel(
    {
      recorder: ui.streamRecorder,
      views: ui.streamViews,
      rooms: ui.heldRooms,
      layouts: ui.layouts,
      tree: ui.elementTree,
      reconciler: ui.reconciler,
      timeline: ui.timeline,
      motions: ui.motions,
      composer: ui.composer,
      clears: ui.clears,
      swaps: ui.swaps,
      settings: ui.streamSettings,
      text: ui.text,
    },
    {
      simulating,
      storyLag: () => game().settledStoryLag(),
      partTargetLive: (element) => ui.timeline.live(element),
      updateElement: (element, state) => ui.elements.updateElement(element, state),
    },
  );
};

export const wireCasts = ({ game, context, simulating }: UIHost, ui: UICollaborators): void => {
  ui.castRecorder = new CastRecorder(ui.stateStore, ui.page, ui.image, ui.clears, ui.scopes, {
    sparkle: () => game().program?.sparkle,
    context,
    mountedEnv: (key) => ui.casts.mountedEnv(key),
    showingAt: (layout) => ui.openShowings.showingAt(layout),
    showingsAfter: (events) => ui.openShowings.lineShowingsAfter(events),
    showingsClosedBy: (events) => ui.openShowings.showingsClosedBy(events),
  });
  ui.casts = new CastChannel(
    {
      recorder: ui.castRecorder,
      tree: ui.elementTree,
      reconciler: ui.reconciler,
      timeline: ui.timeline,
      clears: ui.clears,
      styleImages: ui.styleImages,
      image: ui.image,
      text: ui.text,
    },
    {
      simulating,
      timedPicture: (event) => timedPicture(context(), event),
      updateElement: (element, state) => ui.elements.updateElement(element, state),
    },
  );
  ui.writeTargets = new WriteTargets({
    tree: ui.elementTree,
    composer: ui.composer,
    timeline: ui.timeline,
    streams: ui.streams,
    casts: ui.casts,
    swaps: ui.swaps,
  });
  ui.templatedMounts = new TemplatedMounts(
    {
      dom: ui.dom,
      elements: ui.elements,
      tree: ui.elementTree,
      layouts: ui.layouts,
      settings: ui.streamSettings,
      streams: ui.streams,
      casts: ui.casts,
    },
    { sparkle: () => game().program?.sparkle },
  );
};

export const wirePatches = ({ context, simulating }: UIHost, ui: UICollaborators): void => {
  ui.visibility = new TargetVisibility(
    {
      store: ui.stateStore,
      catalog: ui.catalog,
      tree: ui.elementTree,
      elements: ui.elements,
      showing: ui.showing,
      timeline: ui.timeline,
      composer: ui.composer,
      text: ui.text,
      image: ui.image,
      streams: ui.streams,
    },
    { context },
  );
  ui.style = new StyleChannel(ui.stateStore, ui.elementTree, {
    simulating,
    saveState: (target, style) => ui.stateStore.saveTargetState("style", target, style),
    saveEntryStyle: (target, style, waiting) => ui.streams.saveEntryStyle(target, style, waiting),
    waits: (element) => ui.streams.waits(element),
    updateElement: (element, state) => {
      ui.showing.noteDisplay(element, state.style);
      ui.elements.updateElementUncounted(element, state);
    },
  });
  ui.attributes = new AttributesChannel(ui.stateStore, ui.elementTree, {
    simulating,
    saveState: (target, attributes) => ui.stateStore.saveTargetState("attributes", target, attributes),
    updateElement: (element, state) => ui.elements.updateElement(element, state),
  });
};
