import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import { STREAM_FROM_ATTRIBUTE, STREAM_ORIGIN_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";

interface Marking {
  params?: { element?: string; attributes?: Record<string, string | null> | null };
}

export const marksOrigin = (op: IMessage): boolean =>
  (op as Marking).params?.attributes?.[STREAM_ORIGIN_ATTRIBUTE] != null;

export const originIds = (ops: readonly IMessage[]): string[] =>
  ops.flatMap((op) => {
    const { element, attributes } = (op as Marking).params ?? {};
    return [marksOrigin(op) ? element : undefined, attributes?.[STREAM_FROM_ATTRIBUTE]].filter((id): id is string => Boolean(id));
  });
