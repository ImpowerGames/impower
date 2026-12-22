import type { ElementNode, StreamNode } from "@impower/sparkdown/src/compiler/types";
import { chooseTemplate, type ChooseTemplateOptions } from "@impower/sparkdown/src/compiler/syntax";
import type { Instructions } from "../../../core/types/Instructions";
import type { StreamAheadLine, StreamEntry, StreamState } from "../types/StreamState";
import { isSpeakerTarget } from "../../../core/classes/presenters/InteractiveFictionPresenter";

export interface StreamAt {
  layout: string;
  index: number;
}

export const streamKey = (layout: string, index: number) => `${layout}/${index}`;

export const streamAt = (key: string): StreamAt => {
  const split = key.lastIndexOf("/");
  return { layout: key.slice(0, split), index: Number(key.slice(split + 1)) };
};

export const aheadLine = (beat: Instructions): StreamAheadLine => {
  const line: StreamAheadLine = { text: beat.text ?? {} };
  if (beat.variant) line.variant = beat.variant;
  if (beat.speaker?.character) line.speaker = beat.speaker.character;
  return line;
};

export const numberEntries = (stream: StreamState): void => {
  if (stream.next !== undefined) {
    return;
  }
  stream.entries = stream.entries.map((entry, index) => ({ ...entry, id: index }));
  if (stream.absorbed) {
    stream.absorbed = stream.absorbed.map((entry, index) => ({
      ...entry,
      id: (stream.restart ? 0 : stream.current) + index,
    }));
  }
  stream.next = stream.entries.length - (stream.reserved ?? 0);
};

export const lineEntry = (stream: StreamState): StreamEntry | undefined =>
  stream.after ?? stream.entries.slice(0, stream.entries.length - (stream.reserved ?? 0))[stream.current];

export const holdsWords = (events: readonly { text?: string }[] | undefined): boolean =>
  (events ?? []).some((event) => Boolean(event.text?.trim()));

export const writesWords = (
  text: Instructions["text"],
  cueParenTarget?: string,
): boolean =>
  Object.entries(text ?? {}).some(
    ([target, events]) =>
      !target.startsWith("choice ") &&
      !isSpeakerTarget(target, cueParenTarget) &&
      holdsWords(events),
  );

export function lineLabelled(
  template: ElementNode,
  labels: { variant?: string; speaker?: string },
): ElementNode {
  const { variant: _variant, speaker: _speaker, ...props } = template.props;
  for (const key of ["variant", "speaker"] as const) {
    const value = labels[key];
    if (value) {
      props[key] = { kind: "literal", value };
    }
  }
  return { ...template, props };
}

export function streamTemplate(
  node: StreamNode,
  instructions: Instructions,
  options: Omit<ChooseTemplateOptions, "anySpeaker"> & { cueParenTarget?: string } = {},
): number {
  const { cueParenTarget, ...chooseOptions } = options;
  const lines = Object.keys(instructions.text ?? {}).filter(
    (target) => !target.startsWith("choice ") && !isSpeakerTarget(target, cueParenTarget),
  );
  const speaker = instructions.speaker?.character || undefined;
  return chooseTemplate(
    node,
    lines,
    {
      ...(instructions.variant ? { variant: instructions.variant } : {}),
      ...(speaker ? { speaker } : {}),
    },
    chooseOptions,
  );
}
