import { report } from "../compiler/diagnostics/defineDiagnostics.ts";
import type { Reported } from "../compiler/types/diagnosticTypes";
import diagnostics from "./parseLayerName.diagnostics.ts";
import type { ParsedLayerName } from "./types";

export const ATTRIBUTE_WORD = /^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/;

const LOOK_ALIKE_SPACE = /[^\S \t]|[᠎​⁠]/u;

const trimSpaces = (text: string) => text.replace(/^ +| +$/g, "");

export const parseLayerName = (source: string, path?: string): ParsedLayerName => {
  const result: ParsedLayerName = {
    label: "",
    conditions: [],
    default: false,
    diagnostics: [],
  };
  const invalid = (report: Reported, inArtwork: (path: string) => Reported) => {
    result.diagnostics.push({ report, layer: source, ...(path ? { artworkReport: inArtwork(path) } : {}) });
    return result;
  };
  if (LOOK_ALIKE_SPACE.test(source)) {
    return invalid(report(diagnostics["odd-space-in-layer-name"], { layer: source }), (path) => report(diagnostics["odd-space-in-artwork-layer-name"], { layer: source, path }));
  }
  const name = trimSpaces(source.replaceAll("\t", " "));
  const parts = name.split(/ +/);
  if (parts.length > 1 && parts[parts.length - 1] === "default") {
    result.default = true;
    parts.pop();
  }
  if (!parts[0]?.includes(".")) {
    result.label = parts.shift() ?? "";
    if (!ATTRIBUTE_WORD.test(result.label)) {
      return invalid(report(diagnostics["invalid-layer-label"], { layer: source }), (path) => report(diagnostics["invalid-artwork-layer-label"], { layer: source, path }));
    }
  }
  for (const part of parts) {
    const [group, ...options] = part.split(".");
    if (
      !group ||
      !ATTRIBUTE_WORD.test(group) ||
      !options.length ||
      options.some((option) => !ATTRIBUTE_WORD.test(option))
    ) {
      result.conditions = [];
      const written = { layer: source, condition: part };
      return invalid(report(diagnostics["invalid-layer-condition"], written), (path) => report(diagnostics["invalid-artwork-layer-condition"], { ...written, path }));
    }
    result.conditions.push({ group, options: [...new Set(options)] });
  }
  return result;
};
