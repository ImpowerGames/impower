import { STREAM_PROPS, unknownTemplateFrom, type StreamPropName } from "@impower/sparkdown/src/compiler/syntax";

const STREAM_PROP_TAKES: Readonly<Record<StreamPropName, string>> = {
  advance: "`click`, where each line waits for a click, or `auto`, where each line follows the one before it",
  pause: "a time, how long after a line finishes typing the next one starts",
  replace: "`run`, where each new run replaces the entries of the runs before it",
  carry: "a count, how many of the newest entries stay through a replace and through `[[clear NAME]]`",
  stack:
    "`top`, where lines fill the stream from its top, or `bottom`, where each line arrives at the bottom and the entries before it move up",
};

const STREAM_PROP_FALLBACK: Readonly<Record<StreamPropName, string>> = {
  advance: "waits for a click",
  pause: `pauses for \`${STREAM_PROPS.pause.builtIn}\``,
  replace: "adds to what it holds",
  carry: "carries none",
  stack: "stacks from its top",
};

export const refusedStreamProp = (name: StreamPropName, got: string | number): string =>
  `\`#${name}\` got \`${got}\`. It should be ${STREAM_PROP_TAKES[name]}. This stream ${STREAM_PROP_FALLBACK[name]}.`;

export const refusedAdd = (got: string | number | boolean): string =>
  `\`#add\` got \`${got}\`. It should be \`after\`, where the entry is added when its line ends. This entry is added when its line starts.`;

export const refusedClear = (got: string): string =>
  `\`#clear\` got ${got}. It should be \`true\` or \`false\`. This element keeps its content.`;

export const UNREAD_CLEAR =
  "`#clear` could not be read at this line, because its value raised an error. This element keeps its content.";

export const refusedFrom = (got: string | number | boolean, layout: string, word: string | undefined): string => {
  const reason =
    word === undefined
      ? "It names the element the entry starts level with, by its name or one of its classes."
      : unknownTemplateFrom(layout, word).message.value;
  return `\`#from\` got \`${got}\`. ${reason} This entry arrives as any entry does.`;
};
