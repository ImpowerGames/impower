import { vi } from "vitest";
import { StartWordsMessage, type WordStarts } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StartWordsMessage";
import type { DOMHarness } from "../domTestHarness";

export function wordWaits(h: DOMHarness): () => number[] {
  const starts: WordStarts[] = [];
  const answer = h.router.answer.bind(h.router);
  vi.spyOn(h.router, "answer").mockImplementation((request, work) => {
    if (StartWordsMessage.type.isRequest(request)) {
      void work.then((response) => starts.push((response as { result: WordStarts }).result));
    }
    return answer(request, work);
  });
  return () => starts.map(({ line, resize }) => resize! - line);
}
