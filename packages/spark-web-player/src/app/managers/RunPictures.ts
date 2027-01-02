import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { BatchElementsParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import {
  type WriteImageInstruction,
  WriteImageMessage,
  type WriteImageParams,
} from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import type { BatchPage } from "./BatchPage";
import { carriesStyleBends, type StyleBends } from "./StyleBends";

export type ImageWriteRequest = RequestMessage<string, WriteImageParams>;

export type StagedWrite = Pick<WriteImageParams, "target" | "elements" | "instructions" | "travels">;

export const writeOf = (op: IMessage): ImageWriteRequest | undefined =>
  WriteImageMessage.type.isRequest(op as RequestMessage) ? (op as ImageWriteRequest) : undefined;

export const showsStyledPictures = ({ messages, settledPictures, openingPictures }: BatchElementsParams): boolean =>
  carriesStyleBends(messages) || !!settledPictures?.length || !!openingPictures?.length;

export interface RunStage {
  page: BatchPage | undefined;
  bends: StyleBends;
  settled: (batch: BatchElementsParams) => readonly ImageWriteRequest[];
  stage: (write: StagedWrite) => void;
}

export function stageRun(run: readonly BatchElementsParams[], { page, bends, settled, stage }: RunStage): WriteImageInstruction[] {
  const staged: WriteImageInstruction[] = [];
  const stageAll = (writes: readonly StagedWrite[]) => {
    for (const write of writes) {
      stage(write);
      staged.push(...write.instructions);
    }
  };
  const stageOps = (ops: readonly IMessage[] = []) => {
    for (const op of ops) {
      page?.apply(op);
      const write = writeOf(op);
      if (write) {
        stageAll([write.params]);
      }
    }
  };
  for (const batch of run) {
    stageOps(batch.messages);
    if (batch.sweep) {
      page?.sweep();
    }
    if (carriesStyleBends(batch.messages)) {
      stageAll(bends.drawnAhead(page, batch.messages).map(({ write }) => write));
    }
    stageAll(bends.chooseSettled(page, batch.openingPictures ?? []).map(({ params }) => params));
    stageOps(batch.waitsForPictures);
    stageAll(settled(batch).map(({ params }) => params));
  }
  return staged;
}
