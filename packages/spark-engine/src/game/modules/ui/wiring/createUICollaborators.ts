import { wireBeat, wireContentRecords, wireStyleImages } from "./beatWiring";
import { wireCasts, wireImage, wirePatches, wirePlayback, wireStreams, wireWords } from "./channelWiring";
import { wireRedraws } from "./redrawWiring";
import { wireElements, wireLayouts, wireNavigator, wireReconciler } from "./screenWiring";
import { wireDeclarations, wireLayoutRecords, wireScopes, wireVmReads } from "./storyWiring";
import type { UICollaborators, UIHost } from "./UICollaborators";

export const createUICollaborators = (host: UIHost): UICollaborators => {
  const ui = {} as UICollaborators;
  wireVmReads(host, ui);
  wireDeclarations(host, ui);
  wireScopes(host, ui);
  wireLayoutRecords(host, ui);
  wireStyleImages(host, ui);
  wireContentRecords(host, ui);
  wireBeat(host, ui);
  wireReconciler(host, ui);
  wireNavigator(host, ui);
  wireElements(host, ui);
  wireLayouts(host, ui);
  wirePlayback(host, ui);
  wireWords(host, ui);
  wireImage(host, ui);
  wireStreams(host, ui);
  wireCasts(host, ui);
  wirePatches(host, ui);
  wireRedraws(host, ui);
  return ui;
};
