export interface TextPosition {
  readonly line: number;
  readonly character: number;
}

export const positionAt = (text: string, offset: number): TextPosition => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};
