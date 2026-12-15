export interface ProgramChangeSummary {
  id: number;
  since?: number;
  changedFrom: { [uri: string]: number };
  confined: boolean;
  chunks?: ChunkChanges;
}

export interface RewrittenChunk {
  from: number;
  to: number;
  sharedWords: number;
}

export interface ChunkChanges {
  dropped: number[];
  emitted: number[];
  rewritten: RewrittenChunk[];
  moved: number[];
  initializers: boolean;
}
