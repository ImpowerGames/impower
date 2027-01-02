import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { STYLE_IMAGE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import { LineTexts } from "../channels/LineTexts";
import { SavedContent } from "../channels/SavedContent";
import { StyleBendsMessage } from "../classes/messages/StyleBendsMessage";
import { StyleImagesMessage } from "../classes/messages/StyleImagesMessage";
import { WriteImageMessage } from "../classes/messages/WriteImageMessage";
import { BeatComposer } from "../compose/BeatComposer";
import { BeatMotions } from "../compose/BeatMotions";
import type { MessageWire } from "../compose/ComposePort";
import { PresenceTimeline } from "../compose/PresenceTimeline";
import { SwapGroups } from "../compose/SwapGroups";
import { SettledPictures } from "../compose/SettledPictures";
import { StyleImageController } from "../media/StyleImageController";
import { RefusedProps } from "../utils/refusedProps";
import { removedIn } from "../utils/togetherMotions";
import type { UICollaborators, UIHost } from "./UICollaborators";

export const wireStyleImages = (host: UIHost, ui: UICollaborators): void => {
  const { game, context } = host;
  ui.styleImages = new StyleImageController(ui.stateStore, ui.elementTree, ui.clears, {
    program: () => game().program,
    context,
    replaying: () => game().replaying,
    image: () => ui.image,
    beat: () => ui.motions.beat,
    moving: () => ui.timeline.moving(),
    attached: (element) => ui.elementTree.attached(element),
    leaving: (element) => ui.timeline.insideLeavingRoot(element),
    keepsLook: (element) => ui.timeline.keepsLook(element),
    waitsWith: (element) => ui.swaps.waitsWith(element),
    moves: (element, presence) => ui.timeline.moves(element, presence),
    ownsPresence: (bend, element) => ui.timeline.ownsPresence(bend, element),
    pictureEmptied: (element, emptied) => ui.savedContent.pictureEmptied(element, emptied),
    holderPaths: {
      pathAt: (place, { node, calls }) => node && ui.catalog.pathAt(place, node, calls),
      reached: (target) => ui.clears.drawnPaths(target, ui.stateStore.state.pictureCleared),
    },
    showingClaims: (settled) => ui.showing.showingClaims(settled),
    own: (beat, motion) => ui.motions.own(beat, motion),
    noteBending: (elements) => ui.composer.noteBending(elements),
    markHolder: (element, marks) =>
      ui.elements.updateElement(element, { attributes: { [STYLE_IMAGE_ATTRIBUTE]: marks ? "" : null } }),
    notePictured: (element) => {
      ui.motions.supersedeBeatPictures([element]);
      ui.image.overwritten.add(element);
      ui.timeline.contentsOf(element).add("image");
      ui.composer.noteContent("image", [element], false);
      if (!ui.showing.keptHidden(element)) {
        ui.showing.noteHidden(element, false);
        ui.elementTree.noteEntryUpdate(element, { style: { display: null } });
      }
    },
    empty: (element) => ui.timeline.contentsOf(element).size === 0,
    keptHidden: (element) => ui.showing.keptHidden(element),
    composing: () => ui.composer.composing,
    afterSent: (work) => ui.composer.afterSent(work),
    bend: (params, beat) => {
      ui.composer.flush();
      const request = StyleBendsMessage.type.request(params);
      return ui.composer.composing
        ? host.emitSettled(request)
        : host.settled(request.method, ui.composer.sendBend(request, beat));
    },
    sample: (elements) => {
      ui.composer.flush();
      return host.emitSettled(StyleImagesMessage.type.request({ elements }));
    },
    scriptWaits: (element) =>
      Boolean(
        ui.motions.beat?.held.some((message) => {
          const request = message as RequestMessage<string, any>;
          return (
            WriteImageMessage.type.isRequest(request) &&
            (request.params.elements?.includes(element.id) ??
              ui.elementTree.findElements(request.params.target).includes(element))
          );
        }),
      ),
  });
};

export const wireContentRecords = ({ game, context }: UIHost, ui: UICollaborators): void => {
  ui.savedContent = new SavedContent({
    store: ui.stateStore,
    catalog: ui.catalog,
    tree: ui.elementTree,
    clears: ui.clears,
    styleImages: ui.styleImages,
  });
  ui.lineTexts = new LineTexts(
    { store: ui.stateStore, clears: ui.clears, styleImages: ui.styleImages },
    {
      context,
      sparkle: () => game().program?.sparkle,
      replaying: () => game().replaying,
      showings: () => ui.openShowings.showingsAfter([]),
    },
  );
  ui.settledPictures = new SettledPictures(ui.stateStore, ui.styleImages, ui.morphs, {
    program: () => game().program,
    image: () => ui.image,
    moving: () => ui.timeline.moving(),
    attached: (element) => ui.elementTree.attached(element),
    keptHidden: (element) => ui.showing.keptHidden(element),
    hiddenOnceSettled: (beat) => ui.timeline.hiddenOnceSettled(beat),
  });
};

export const wireBeat = (host: UIHost, ui: UICollaborators): void => {
  const { game, context } = host;
  const wire: MessageWire = {
    send: (message) => host.send(message),
    expect: (request) => game().connection.expect(request),
    cancel: (id, error) => game().connection.cancel(id, error),
  };
  ui.composer = new BeatComposer(ui.stateStore, ui.catalog, ui.styleImages, ui.settledPictures, {
    wire,
    context,
    replaying: () => game().replaying,
    beatPlaying: () => ui.playback.playing,
    endsTransitions: () => ui.timeline.endsTransitions(),
    breakpoints: () => host.breakpoints(),
    beat: () => ui.motions.beat,
    inside: (element, holders) => ui.elementTree.inside(element, holders),
    showingClaims: (settled) => ui.showing.showingClaims(settled),
    settlingElements: (beat) => ui.timeline.settlingElements(beat),
    startMotions: (beat) => ui.motions.startMotions(beat),
    settleBeat: (beat) => ui.motions.settleBeat(beat),
    beatSent: (beat, waits) => ui.motions.beatSent(beat, waits),
    stand: (standing) => ui.screenStanding.stand(standing),
    locate: (source) => game().getDocumentLocation(source),
    mayResize: (elements) => ui.timeline.mayResize(elements),
    resizesOnArrival: (elements) => ui.timeline.resizesOnArrival(elements),
    removedIds: () => removedIn(ui.timeline.retiring),
    swaps: () => ui.swaps,
    settledStoryLag: () => game().settledStoryLag(),
  });
  const ordered: MessageWire = { ...wire, send: (message) => ui.composer.lines.send(message) };
  ui.motions = new BeatMotions(ui.composer, ui.elementTree, {
    wire: ordered,
    context,
    storyLag: () => game().storyLag(),
    settledStoryLag: () => game().settledStoryLag(),
    moving: () => ui.timeline.moving(),
    transitionsLayout: () => ui.timeline.transitionsLayout(),
    retiring: () => ui.timeline.retiring,
    endAnimations: (elements) => ui.timeline.endAnimations(elements),
    retimePictures: (from, to) => ui.image.retimeSent(from, to),
    dropExits: (drops) => ui.timeline.dropExits(drops),
    emitSettled: (request) => host.emitSettled(request),
    retimeWords: (time, clock) => {
      ui.text.retime(time, clock);
      ui.streams.retime(time, clock);
      ui.page.retime(time, clock);
    },
  });
  ui.swaps = new SwapGroups(ui.composer, new RefusedProps(game), {
    wire: ordered,
    read: (prop, env) => ui.bindings.trapped(() => ui.bindings.passingNil(() => ui.props.resolveProp(prop, env))),
    text: (value) => ui.props.textOf(value),
    styles: () => context()?.style as Record<string, unknown> | undefined,
    settledStoryLag: () => game().settledStoryLag(),
    shownNow: () => context()!.system.now() - game().module.audio.outputLatency * 1000,
    attached: (element) => ui.elementTree.attached(element),
    find: (id) => ui.elementTree.findElementById(id),
    losesContent: (element) => ui.timeline.losesContent(element),
    transitionsLayout: () => ui.timeline.transitionsLayout(),
    update: (element, state) => ui.elements.updateElementUncounted(element, state),
    settled: (request, answer) => void host.settled(request.method, answer),
  });
  ui.timeline = new PresenceTimeline(ui.composer, ui.motions, ui.styleImages.bends, ui.elementTree, ui.swaps, {
    program: () => game().program,
    context,
    replaying: () => game().replaying,
    reactive: () => host.reactive(),
    beatPlaying: () => ui.playback.playing,
    epoch: () => game().connection.epoch,
    mountedScopes: () => [...ui.layouts.values()].map(({ name }) => ({ layout: name })),
    namesIn: (element) => ui.showing.heldNames(element),
    keepsRoom: (element) => ui.streams.keepsRoom(element),
    keptHidden: (element) => ui.showing.isHidden(element),
    updateElement: (element, state) => ui.elements.updateElement(element, state),
    destroyElement: (element, retired) => ui.elements.destroyElement(element, retired),
    endRegionsWithin: (element) => ui.reconciler.endRegionsWithin(element),
    releaseRetiredLayout: (pin) => game().module.assets?.releaseRetiredLayout(pin),
    rewrite: (kind, element) =>
      void (kind === "text"
        ? ui.text.writeElements(element.name, [element], null, true)
        : ui.image.writeTo(element.name, [element], null, true)),
    rewriteRemounted: (roots) => ui.restorer.rewriteRemounted(roots),
    emitSettled: (request) => host.emitSettled(request),
    settled: (method, answer) => host.settled(method, answer),
  });
};
