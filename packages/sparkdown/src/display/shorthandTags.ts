interface Shorthand {
  mark: string;
  tag: string;
  leastMarks: number;
  fixedArgument?: string;
}

const SHORTHANDS: readonly Shorthand[] = [
  { mark: "*", tag: "b", leastMarks: 1 },
  { mark: "/", tag: "i", leastMarks: 1 },
  { mark: "_", tag: "u", leastMarks: 1 },
  { mark: "-", tag: "s", leastMarks: 1, fixedArgument: "" },
  { mark: "^", tag: "align", leastMarks: 1, fixedArgument: "center" },
  { mark: "~", tag: "wavy", leastMarks: 2 },
  { mark: ":", tag: "shaky", leastMarks: 2 },
];

export function markTags(mark: string): { open: string; close: string } | undefined {
  const shorthand = SHORTHANDS.find((entry) => entry.mark === mark[0]);
  if (!shorthand || mark.length < shorthand.leastMarks) return undefined;
  const argument = shorthand.fixedArgument ?? `${mark.length - shorthand.leastMarks + 1}`;
  return {
    open: argument ? `${shorthand.tag}=${argument}` : shorthand.tag,
    close: `/${shorthand.tag}`,
  };
}

export function tagMark(tag: string): string | undefined {
  return SHORTHANDS.find((entry) => entry.tag === tag.toLowerCase())?.mark;
}

export function tagMarks(content: string): { tag: string; marks: string } | undefined {
  const [, tag, argument = ""] = /^([a-z]+)(?:=(.*))?$/.exec(content) ?? [];
  const shorthand = SHORTHANDS.find((entry) => entry.tag === tag);
  if (!shorthand) return undefined;
  if (shorthand.fixedArgument !== undefined) {
    return argument === shorthand.fixedArgument
      ? { tag: shorthand.tag, marks: shorthand.mark.repeat(shorthand.leastMarks) }
      : undefined;
  }
  const level = /^[1-9][0-9]?$/.test(argument) ? Number(argument) : 0;
  return level > 0
    ? { tag: shorthand.tag, marks: shorthand.mark.repeat(level + shorthand.leastMarks - 1) }
    : undefined;
}
