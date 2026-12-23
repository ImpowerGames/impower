// Types for preview-fixture.mjs, for the TypeScript tests that build its
// project in memory.

export interface PreviewFixtureTarget {
  line: number;
  word: string;
  lineText: string;
  dialogue: { line: number; word: string };
  sceneLines: number;
  thenLines: number;
}

export function buildPreviewFixture(options?: {
  beforeLines?: number;
  thenLines?: number;
}): { files: Map<string, string>; target: PreviewFixtureTarget };

export function buildLoopFixture(options?: { passes?: number }): {
  files: Map<string, string>;
  target: PreviewFixtureTarget & { passes: number };
};

export function buildBeatsFixture(options?: { lines?: number }): {
  files: Map<string, string>;
  target: { line: number; sceneLines: number };
};

export function buildChunksFixture(options?: {
  scenes?: number;
  linesPerScene?: number;
  thenLines?: number;
}): {
  files: Map<string, string>;
  target: { line: number; scenes: number; sceneLines: number };
};

export function writePreviewFixture(
  dir: string,
  fixture?: { files: Map<string, string>; target: PreviewFixtureTarget },
): PreviewFixtureTarget;
