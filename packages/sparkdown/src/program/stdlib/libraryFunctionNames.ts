import { isNativeFunction } from "./nativeFunctions";
import { isStateAwareStdLib } from "./StdLibSignatures";

export const INK_LIST_BUILTINS: ReadonlySet<string> = new Set([
  "LIST_ALL",
  "LIST_COUNT",
  "LIST_INVERT",
  "LIST_MAX",
  "LIST_MIN",
  "LIST_RANDOM",
  "LIST_VALUE",
]);

export function isLibraryFunctionName(name: string): boolean {
  return (
    isNativeFunction(name) ||
    name === "TURNS_SINCE" ||
    name === "READ_COUNT" ||
    INK_LIST_BUILTINS.has(name) ||
    isStateAwareStdLib(name)
  );
}
