import { ContentRestorer } from "../channels/ContentRestorer";
import { LoadedContent } from "../channels/LoadedContent";
import { ReplayMounts } from "../channels/ReplayMounts";
import { UnwrittenTargets } from "../channels/UnwrittenTargets";
import { RedrawSweep } from "../compose/RedrawSweep";
import { ScreenStanding } from "../compose/ScreenStanding";
import type { UICollaborators, UIHost } from "./UICollaborators";

export const wireRedraws = (host: UIHost, ui: UICollaborators): void => {
  const { game, simulating } = host;
  ui.loadedContent = new LoadedContent({
    store: ui.stateStore,
    catalog: ui.catalog,
    layouts: ui.layouts,
    tree: ui.elementTree,
    roots: ui.roots,
    clears: ui.clears,
    saved: ui.savedContent,
    text: ui.text,
    image: ui.image,
  });
  ui.screenStanding = new ScreenStanding(
    {
      store: ui.stateStore,
      build: ui.screenBuild,
      content: ui.loadedContent,
      tree: ui.elementTree,
      clears: ui.clears,
      styleImages: ui.styleImages,
      composer: ui.composer,
      timeline: ui.timeline,
      navigator: ui.navigator,
      casts: ui.casts,
    },
    { program: () => game().program },
  );
  ui.unwrittenTargets = new UnwrittenTargets({
    store: ui.stateStore,
    catalog: ui.catalog,
    tree: ui.elementTree,
    clears: ui.clears,
    saved: ui.savedContent,
    composer: ui.composer,
    timeline: ui.timeline,
    showing: ui.showing,
    elements: ui.elements,
    text: ui.text,
    image: ui.image,
    streams: ui.streams,
  });
  ui.restorer = new ContentRestorer(
    {
      store: ui.stateStore,
      tree: ui.elementTree,
      saved: ui.savedContent,
      timeline: ui.timeline,
      composer: ui.composer,
      styleImages: ui.styleImages,
      text: ui.text,
      image: ui.image,
      style: ui.style,
      attributes: ui.attributes,
      page: ui.page,
      streams: ui.streams,
      casts: ui.casts,
    },
    { simulating },
  );
  ui.sweep = new RedrawSweep(
    {
      tree: ui.elementTree,
      composer: ui.composer,
      navigator: ui.navigator,
      standing: ui.screenStanding,
      restorer: ui.restorer,
      cutscenes: ui.cutsceneScreen,
    },
    {
      epoch: () => game().connection.epoch,
      presentation: () => host.presentation(),
      endsTransitions: () => ui.timeline.endsTransitions(),
      composeWait: (work) => host.composeWait(work),
      emit: (message) => void host.emit(message),
    },
  );
  ui.replayMounts = new ReplayMounts(ui.layouts, ui.reconciler, ui.streams, ui.casts);
};
