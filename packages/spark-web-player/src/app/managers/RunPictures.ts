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

export interface StagedSlot {
  property: "background_image" | "mask_image";
  base: string;
}

export function kindsOf(slots: readonly StagedSlot[][], prefix: string, fallback?: string): StagedSlot[] {
  if (slots.length === 0 && fallback !== undefined) {
    return [{ property: "background_image", base: `${prefix}:${fallback}:background_image:0` }];
  }
  const first = new Map<string, StagedSlot>();
  for (const slot of slots.flat()) {
    if (!first.has(slot.property)) {
      first.set(slot.property, { property: slot.property, base: `${prefix}:${slot.base}` });
    }
  }
  return [...first.values()];
}

export const writeOf = (op: IMessage): ImageWriteRequest | undefined =>
  WriteImageMessage.type.isRequest(op as RequestMessage) ? (op as ImageWriteRequest) : undefined;

export const showsStyledPictures = ({ messages, settledPictures, openingPictures }: BatchElementsParams): boolean =>
  carriesStyleBends(messages) || !!settledPictures?.length || !!openingPictures?.length;

export interface RunStage {
  page: BatchPage | undefined;
  bends: StyleBends;
  settled: (batch: BatchElementsParams) => readonly ImageWriteRequest[];
  stage: (write: StagedWrite) => void;
  wait: (write: StagedWrite) => void;
}

export function stageRun(run: readonly BatchElementsParams[], { page, bends, settled, stage, wait }: RunStage): WriteImageInstruction[] {
  const staged = new Set<WriteImageInstruction>();
  const parked = new Set<WriteImageInstruction>();
  const stageAll = (writes: readonly StagedWrite[], by = stage) => {
    for (const write of writes) {
      by(write);
      write.instructions.forEach((instruction) => staged.add(instruction));
    }
  };
  const stageOps = (ops: readonly IMessage[] = [], by = stage) => {
    for (const op of ops) {
      page?.apply(op);
      const write = writeOf(op);
      if (write) {
        stageAll([write.params], by);
      }
    }
  };
  for (const batch of run) {
    stageOps(batch.messages);
    if (batch.sweep) {
      page?.sweep();
    }
    if (carriesStyleBends(batch.messages)) {
      for (const { write, later } of bends.drawnAhead(page, batch.messages)) {
        stageAll([write]);
        if (later) {
          write.instructions.forEach((instruction) => parked.add(instruction));
        }
      }
    }
    stageAll(bends.chooseSettled(page, batch.openingPictures ?? []).map(({ params }) => params));
    stageOps(batch.waitsForPictures, wait);
    stageAll(settled(batch).map(({ params }) => params), batch.settled ? stage : wait);
  }
  return [...staged].filter((instruction) => !parked.has(instruction));
}
