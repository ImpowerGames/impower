import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { finalBeatWritePhase } from "../../../core/classes/presenters/beatWrites";
import { WriteTextMessage, type WriteTextParams } from "../classes/messages/WriteTextMessage";

type TextWrite = RequestMessage<string, WriteTextParams>;

const textWrite = (message: IMessage): TextWrite | undefined =>
  WriteTextMessage.type.isRequest(message as RequestMessage) ? (message as TextWrite) : undefined;

const wholeWrite = (write: TextWrite): TextWrite => {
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

const staying = (write: TextWrite, leaving: ReadonlySet<string>): TextWrite | false => {
  const { elements } = write.params;
  const kept = elements?.filter((id) => !leaving.has(id));
  return elements && kept!.length === 0 ? false : { ...write, params: { ...write.params, ...(kept ? { elements: kept } : {}) } };
};

const replaces = (later: TextWrite, { params: { target, elements } }: TextWrite): boolean =>
  later.params.elements && elements
    ? elements.every((id) => later.params.elements!.includes(id))
    : later.params.target === target && !later.params.elements;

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

  take(next: readonly IMessage[], leaving: ReadonlySet<string>): IMessage[] {
    const writes = next.flatMap((message) => textWrite(message) ?? []);
    return this._left.splice(0).flatMap((message) => {
      const left = textWrite(message);
      const write = left && staying(left, leaving);
      return left && (!write || writes.some((later) => replaces(later, write))) ? [] : [write || message];
    });
  }
}
