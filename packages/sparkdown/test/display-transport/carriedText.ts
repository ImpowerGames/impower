import { carryBuiltDirective } from "../../src/compiler/utils/carryDirective";
import { DIRECTIVE_CLOSERS } from "../../src/compiler/utils/readDirective";
import { directiveCode } from "../../src/display/displayStyle";

export function carriedText(written: string): string {
  let out = "";
  for (let i = 0; i < written.length; ) {
    const char = written[i]!;
    if (char === "\\") {
      out += written.slice(i, i + 2);
      i += 2;
      continue;
    }
    const bracket =
      char === "[" && written[i + 1] === "["
        ? ("image" as const)
        : char === "(" && written[i + 1] === "("
          ? ("audio" as const)
          : undefined;
    const end = bracket ? written.indexOf(DIRECTIVE_CLOSERS[bracket], i + 2) : -1;
    if (bracket && end >= 0) {
      out += directiveCode(carryBuiltDirective(bracket, written.slice(i + 2, end)));
      i = end + 2;
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}
