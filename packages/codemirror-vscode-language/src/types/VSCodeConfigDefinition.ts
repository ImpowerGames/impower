export interface VSCodeConfigDefinition {
  comments?: {
    lineComment?: string;
    blockComment?: string[];
  };
  brackets?: string[][];
  autoClosingPairs?: { open: string; close: string; notIn?: string[] }[];
  autoCloseBefore?: string;
  surroundingPairs?: string[][];
  wordChars?: string;
  wordPattern?: {
    pattern: string;
    flags: string;
  };
  indentationRules?: {
    increaseIndentPattern?: string;
    decreaseIndentPattern?: string;
    indentNextLinePattern?: string;
    unIndentedLinePattern?: string;
  };
  onEnterRules?: {
    beforeText: string;
    afterText?: string;
    previousLineText?: string;
    action: {
      indent: string;
      appendText?: string;
      deleteText?: string;
      removeText?: number;
    };
  }[];
  folding?: {
    markers?: {
      start?: string;
      end?: string;
    };
  };
}
