export interface SourceMetadata {
  fileName: string | null;
  filePath: string | null;
  startLineNumber: number;
  endLineNumber: number;
  startCharacterNumber: number;
  endCharacterNumber: number;
}

export interface DiagnosticDetail {
  code: string;
  data?: unknown;
}

export type ErrorHandler = (
  message: string,
  type: ErrorType,
  source: SourceMetadata | null,
  detail?: DiagnosticDetail | null,
) => void;

export enum ErrorType {
  Error = 1,
  Warning = 2,
  Information = 3,
  Hint = 4,
}
