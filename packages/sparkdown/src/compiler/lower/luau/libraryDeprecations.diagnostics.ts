import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "deprecated-math-atan2": {
    severity: "information",
    text: "`math.atan2(y, x)` is deprecated in Luau. Use the 2-arg form `math.atan(y, x)` instead.",
  },
  "deprecated-math-pow": {
    severity: "information",
    text: "`math.pow(a, b)` is deprecated in Luau. Use the `^` exponentiation operator instead (`a ^ b`).",
  },
  "deprecated-table-foreach": {
    severity: "information",
    text: "`table.foreach` is deprecated in Luau. Use `for k, v in pairs(t) do … end`.",
  },
  "deprecated-table-foreachi": {
    severity: "information",
    text: "`table.foreachi` is deprecated in Luau. Use `for i, v in ipairs(t) do … end`.",
  },
  "deprecated-table-getn": {
    severity: "information",
    text: "`table.getn(t)` is deprecated in Luau. Use the length operator `#t` instead.",
  },
  "deprecated-table-maxn": {
    severity: "information",
    text: "`table.maxn(t)` is deprecated in Luau. If you need to scan sparse integer keys, write the loop explicitly with `pairs`.",
  },
  "deprecated-unpack": {
    severity: "information",
    text: "The global `unpack` is deprecated in Luau. Use `table.unpack(t)` instead.",
  },
});
