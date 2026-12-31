import { BUILTINS_PRELUDE_SOURCE } from "../src/compiler/builtins";

const BUILTIN_HEADERS = new Set(
  [...BUILTINS_PRELUDE_SOURCE.matchAll(/^((?:define|layout|component) [\w.]+)/gm)].map((match) => match[1]!),
);

export const defineHeader = (target: string): string =>
  `${BUILTIN_HEADERS.has(`define ${target}`) ? "override" : "define"} ${target}`;

export const layoutHeader = (name: string): string =>
  `${BUILTIN_HEADERS.has(`layout ${name}`) ? "replace " : ""}layout ${name}`;
