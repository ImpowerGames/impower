export interface InstructionOptions {
  delay?: number;
  choice?: boolean;
  character?: string;
  variant?: string;
  spoken?: boolean;
  marks?: ContentMark[];
  placements?: Map<object, number>;
}

export interface ContentMark {
  at: number;
  time?: number;
}
