interface Shorthand {
  mark: string;
  tag: string;
  leastMarks: number;
  mostMarks?: number;
  fixedArgument?: string;
  bareLeast?: boolean;
}

const SHORTHANDS: readonly Shorthand[] = [
  { mark: "*", tag: "b", leastMarks: 1 },
  { mark: "/", tag: "i", leastMarks: 1, mostMarks: 1 },
  { mark: "_", tag: "u", leastMarks: 1 },
  { mark: "-", tag: "s", leastMarks: 1, mostMarks: 2, bareLeast: true },
  { mark: "^", tag: "align", leastMarks: 1, fixedArgument: "center" },
  { mark: "~", tag: "wavy", leastMarks: 2 },
  { mark: ":", tag: "shaky", leastMarks: 2 },
];

export function markTags(mark: string): { open: string; close: string } | undefined {
  const shorthand = SHORTHANDS.find((entry) => entry.mark === mark[0]);
  if (!shorthand || mark.length < shorthand.leastMarks) return undefined;
  if (shorthand.mostMarks !== undefined && mark.length > shorthand.mostMarks) return undefined;
  const level = mark.length - shorthand.leastMarks + 1;
  const argument = shorthand.fixedArgument ?? (shorthand.bareLeast && level === 1 ? "" : `${level}`);
  return {
    open: argument ? `${shorthand.tag}=${argument}` : shorthand.tag,
    close: `/${shorthand.tag}`,
  };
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
  const level = argument === "" && shorthand.bareLeast ? 1 : /^[1-9][0-9]?$/.test(argument) ? Number(argument) : 0;
  const marks = level + shorthand.leastMarks - 1;
  return level > 0 && (shorthand.mostMarks === undefined || marks <= shorthand.mostMarks)
    ? { tag: shorthand.tag, marks: shorthand.mark.repeat(marks) }
    : undefined;
}
