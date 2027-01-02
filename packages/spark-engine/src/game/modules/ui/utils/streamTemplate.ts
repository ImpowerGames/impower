import { ownEntry } from "../../../core/utils/ownEntry";
import type { ElementNode, StreamNode } from "@impower/sparkdown/src/compiler/types";
import { chooseTemplate, templateSignature, type ChooseTemplateOptions } from "@impower/sparkdown/src/compiler/syntax";
import type { Instructions } from "../../../core/types/Instructions";
import type { Element } from "../classes/helpers/Element";
import type { DrawnStream, StreamAheadLine, StreamEntry, StreamState } from "../types/StreamState";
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
  const line: StreamAheadLine = { text: { ...beat.text } };
  if (beat.variant) line.variant = beat.variant;
  if (beat.speaker?.character) line.speaker = beat.speaker.character;
  if (beat.passedLayouts) line.passed = beat.passedLayouts;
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

export const streamIn = (stream: StreamState, drawing: string): DrawnStream => {
  const gone = (entry: StreamEntry) => entry.left?.includes(drawing) ?? false;
  const emptiedHere = ownEntry(stream.emptied, drawing);
  return emptiedHere !== undefined || stream.entries.some(gone)
    ? {
        ...stream,
        entries: stream.entries.filter((entry) => !gone(entry)),
        current: stream.entries.slice(0, stream.current).filter((entry) => !gone(entry)).length,
        emptiedHere,
      }
    : stream;
};

export const streamEntry = (
  node: StreamNode,
  template: number,
  { variant, speaker, extended }: Instructions,
  text: StreamEntry["text"],
): StreamEntry => {
  const entry: StreamEntry = { template, templateKey: templateSignature(node.templates[template]!), text };
  if (variant) {
    entry.variant = variant;
  }
  if (speaker?.character) {
    entry.speaker = speaker.character;
  }
  const shown = Object.fromEntries(
    Object.entries(extended ?? {}).filter(([target, count]) => count > 0 && ownEntry(text, target)),
  );
  if (Object.keys(shown).length > 0) {
    entry.shown = shown;
  }
  return entry;
};

export const knownAfter = (
  stream: StreamState | undefined,
  repeat: boolean,
  key: string,
  continues: (last: StreamEntry | undefined) => boolean,
): boolean | undefined => {
  if (!stream || (repeat && stream.key !== key)) {
    return undefined;
  }
  const last = stream.after ?? stream.entries[stream.entries.length - (stream.reserved ?? 0) - 1];
  return repeat || continues(last) ? stream.after !== undefined : undefined;
};

export const firstNamed = (root: Element, word: string, skip: ReadonlySet<Element>): Element | undefined => {
  for (const child of root.children) {
    if (skip.has(child)) {
      continue;
    }
    const found = child.name.split(" ").includes(word) ? child : firstNamed(child, word, skip);
    if (found) {
      return found;
    }
  }
  return undefined;
};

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
