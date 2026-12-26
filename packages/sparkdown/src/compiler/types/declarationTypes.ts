export type DeclarationRange = [
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
];

export const DECLARATION_LOCATION_KEYS = [
  "functionLocations",
  "sceneLocations",
  "branchLocations",
  "labelLocations",
] as const;

export type ScriptDeclarations = Record<
  (typeof DECLARATION_LOCATION_KEYS)[number],
  [name: string, range: DeclarationRange][]
> & {
  globalFunctions: string[];
  flowEnds: [headerLine: number, endLine: number][];
  sceneSpans: [headerLine: number, lastLine: number][];
  storeTypes: [name: string, annotation: string][];
};
