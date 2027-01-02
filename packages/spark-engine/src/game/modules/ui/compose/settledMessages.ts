import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import { SWAP_STATE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import { DestroyElementMessage } from "../classes/messages/DestroyElementMessage";
import { ShowingMessage } from "../classes/messages/ShowingMessage";
import { UpdateElementMessage } from "../classes/messages/UpdateElementMessage";
import type { ComposePort } from "./ComposePort";
import type { BeatWait } from "./Composition";
import type { ShowingMarks } from "./ShowingMarks";

export const settledMessages = (
  port: Pick<ComposePort, "breakpoints" | "settlingElements" | "showingClaims" | "swaps">,
  marks: Pick<ShowingMarks, "matches">,
  beats: readonly BeatWait[],
): IMessage[] | undefined => {
  const settling = beats.map((beat) => port.settlingElements(beat));
  const gone = new Set(settling.flatMap((each) => each.gone));
  const hidden = new Set(settling.flatMap((each) => each.hidden));
  const claims = port.showingClaims(true);
  const { waiting } = port.swaps();
  if (gone.size === 0 && hidden.size === 0 && waiting.length === 0 && marks.matches(claims)) {
    return undefined;
  }
  const breakpoints = port.breakpoints();
  return [
    ...[...gone].map((element) => DestroyElementMessage.type.request({ element: element.id, retired: true })),
    ...[...hidden].map((element) => UpdateElementMessage.type.request({ element: element.id, style: { display: "none" }, breakpoints })),
    ...waiting.map((element) =>
      UpdateElementMessage.type.request({ element: element.id, attributes: { [SWAP_STATE_ATTRIBUTE]: null }, breakpoints }),
    ),
    ShowingMessage.type.notification({ changes: Object.fromEntries(claims), reset: true }),
  ];
};
