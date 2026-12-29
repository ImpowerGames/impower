import { withoutErrorTypes } from "@impower/sparkdown/src/compiler/typecheck";

const CHECKED = /^@checked /;

export const readableType = (type: string, truncated: boolean): string =>
  `${withoutErrorTypes(type.replace(CHECKED, ""))}${truncated ? "…" : ""}`;
