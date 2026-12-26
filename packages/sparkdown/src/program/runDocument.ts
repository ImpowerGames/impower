import type { SourceLocation } from "../compiler/types/programAddress";

export const RUN_QUERY = "?run=";

export const runDeclarationHead = (wrapper: string): string =>
  `\nfunction ${wrapper}()\n`;

const HEAD_LINES = runDeclarationHead("").split("\n").length - 1;

export const authoredLocation = <
  T extends Pick<SourceLocation, "uri" | "startLine" | "endLine">,
>(
  location: T,
): T => {
  const query = location.uri.indexOf(RUN_QUERY);
  if (query < 0) {
    return location;
  }
  return {
    ...location,
    uri: location.uri.slice(0, query),
    startLine: Math.max(0, location.startLine - HEAD_LINES),
    endLine: Math.max(0, location.endLine - HEAD_LINES),
  };
};
