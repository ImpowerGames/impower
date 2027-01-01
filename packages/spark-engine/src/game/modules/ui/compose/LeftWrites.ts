import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { finalBeatWritePhase } from "../../../core/classes/presenters/beatWrites";
import { getTimeValue } from "../../../core/utils/getTimeValue";
import { WriteImageMessage, type WriteImageInstruction, type WriteImageParams } from "../classes/messages/WriteImageMessage";
import { WriteTextMessage, type WriteTextParams } from "../classes/messages/WriteTextMessage";

type TextWrite = RequestMessage<string, WriteTextParams>;

type PictureWrite = RequestMessage<string, WriteImageParams>;

const textWrite = (message: IMessage): TextWrite | undefined =>
  WriteTextMessage.type.isRequest(message as RequestMessage) ? (message as TextWrite) : undefined;

const pictureWrite = (message: IMessage): PictureWrite | undefined =>
  WriteImageMessage.type.isRequest(message as RequestMessage) ? (message as PictureWrite) : undefined;

export const wholeWrite = (write: TextWrite): TextWrite => {
  const { target, instructions, textEffects, elements } = write.params;
  const last = finalBeatWritePhase(instructions);
  return {
    ...write,
    params: {
      target,
      instructions: last?.kind === "erase" ? [] : last?.kind === "write" ? last.events : instructions,
      ...(textEffects ? { textEffects } : {}),
      instant: true,
      ...(elements ? { elements } : {}),
    },
  };
};

const staying = <W extends TextWrite | PictureWrite>(write: W, leaving: ReadonlySet<string>): W | false => {
  const { elements } = write.params;
  const kept = elements?.filter((id) => !leaving.has(id));
  return elements && kept!.length === 0 ? false : { ...write, params: { ...write.params, ...(kept ? { elements: kept } : {}) } };
};

const replaces = (later: TextWrite, { params: { target } }: TextWrite): boolean => later.params.target === target && !later.params.elements;

const drawsFrom = ({ control, content }: WriteImageInstruction, { time }: WriteImageParams, from: number): boolean =>
  control === "show" && content !== undefined && (time ?? from) + (getTimeValue(content.enterAnimations?.[0]?.timing.delay) ?? 0) * 1000 >= from;

export class LeftWrites {
  protected _left: IMessage[] = [];

  add(messages: readonly IMessage[]): void {
    this._left.push(...messages.map((message) => {
      const write = textWrite(message);
      return write ? wholeWrite(write) : message;
    }));
  }

  forget(): void {
    this._left = [];
  }

  dropPictures(target: string, from: number): (string | number)[] {
    const dropped: (string | number)[] = [];
    this._left = this._left.flatMap((message) => {
      const write = pictureWrite(message);
      if (write?.params.target !== target) {
        return [message];
      }
      const kept = [...write.params.instructions.keys()].filter((i) => !drawsFrom(write.params.instructions[i]!, write.params, from));
      const instructions = kept.map((i) => write.params.instructions[i]!);
      if (instructions.length === write.params.instructions.length) {
        return [message];
      }
      dropped.push(write.id);
      const travels = write.params.travels?.map((travel) => ({ ...travel, instruction: kept.indexOf(travel.instruction) }));
      return instructions.length > 0 ? [{ ...write, params: { ...write.params, instructions, ...(travels ? { travels } : {}) } }] : [];
    });
    return dropped;
  }

  take(next: readonly IMessage[], removed: ReadonlySet<string>, leaving: Iterable<string>): IMessage[] {
    const writes = next.flatMap((message) => textWrite(message) ?? []);
    const gone = new Set([...removed, ...leaving, ...writes.flatMap(({ params }) => params.elements ?? [])]);
    return this._left.splice(0).flatMap((message) => {
      const picture = pictureWrite(message);
      if (picture) {
        return staying(picture, removed) || [];
      }
      const left = textWrite(message);
      const write = left && staying(left, gone);
      return left && (!write || writes.some((later) => replaces(later, write))) ? [] : [write || message];
    });
  }
}
