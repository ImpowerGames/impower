import {
  closeMatchesOf,
  closeMatchOf,
  expectedTextOf,
  stillExpected,
  type FixKind,
} from "@impower/sparkdown/src/compiler/diagnostics";
import { clauseWordKindFixOf, usingLineFixOf } from "@impower/sparkdown/src/compiler/syntax";
import { INCLUDE_LINE_MESSAGE } from "@impower/sparkdown/src/compiler/lower";
import {
  ADD_ASSET_COMMAND,
  missingAssetOf,
  type MissingAsset,
} from "@impower/sparkdown/src/compiler/diagnostics";
import {
  TOP_LEVEL_STATEMENT_MESSAGE,
  runnableTopLevelRuns,
  topLevelNodes,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  STORE_INSIDE_FLOW_MESSAGE,
  assignmentFixOf,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  closeQuoteMessage,
  quotePathMessage,
  runFixesOf,
  type RunFix,
} from "@impower/sparkdown/src/compiler/story";
import { listedLayoutOf, redefinitionEdit, redefinitionOf, redundantDeclareOf, unknownPropertyOf } from "@impower/sparkdown/src/compiler/types";
import type { SyntaxNode, Tree } from "@lezer/common";
import {
  CodeAction,
  CodeActionKind,
  type Diagnostic,
  type MarkupContent,
  type TextEdit,
} from "vscode-languageserver";
import type { TextDocument } from "vscode-languageserver-textdocument";
import { TODO_NOTE_SOURCE } from "./getTodoNotes";
import {
  SLASH_COMMENT_FIX_DONE,
  SLASH_COMMENT_FIX_TITLE,
  slashCommentFixOf,
} from "./slashCommentFix";

export type ActionableDiagnostic = Omit<Diagnostic, "message"> & {
  message: string | MarkupContent;
};

export interface DiagnosticEditAction {
  name: string;
  done: string;
  expect?: string;
  kind?: FixKind;
  changes: { from: number; to: number; insert: string }[];
}

export interface DiagnosticCommandAction {
  name: string;
  command: { command: string; arguments?: unknown[] };
}

export type DiagnosticAction = DiagnosticEditAction | DiagnosticCommandAction;

type QuickFixData = Pick<DiagnosticEditAction, "done" | "expect" | "kind">;

const QUICK_FIXES = new Map<
  string,
  (
    document: TextDocument,
    diagnostic: ActionableDiagnostic,
    startSceneMissingIn?: Tree,
  ) => CodeAction[]
>([
  [
    INCLUDE_LINE_MESSAGE,
    (document, diagnostic) => [
      quickFix("Delete this line", "Line deleted.", document, diagnostic, [
        deleteLine(document, diagnostic.range.start.line),
      ]),
    ],
  ],
  [
    STORE_INSIDE_FLOW_MESSAGE,
    (document, diagnostic) => {
      const assignment = assignmentFixOf(diagnostic.data);
      return assignment === undefined
        ? []
        : [
            quickFix(
              "Change to an assignment",
              "Changed to an assignment.",
              document,
              diagnostic,
              [{ range: diagnostic.range, newText: assignment }],
            ),
          ];
    },
  ],
  [
    TOP_LEVEL_STATEMENT_MESSAGE,
    (document, diagnostic, startSceneMissingIn) => {
      const wrap =
        startSceneMissingIn &&
        wrapInStartScene(document, startSceneMissingIn, diagnostic);
      return wrap
        ? [
            quickFix(
              "Wrap in scene start",
              "Wrapped in scene start.",
              document,
              diagnostic,
              [wrap],
            ),
          ]
        : [];
    },
  ],
]);

export const getCodeActions = (
  document: TextDocument | undefined,
  diagnostics: readonly ActionableDiagnostic[],
  startSceneMissingIn?: Tree,
  projectRoot?: string,
  tree?: Tree | null,
): CodeAction[] => {
  if (!document) {
    return [];
  }
  return diagnostics.flatMap((diagnostic) => {
    const expected = expectedTextOf(diagnostic.data);
    if (
      expected !== undefined &&
      !stillExpected(
        document.getText(),
        document.offsetAt(diagnostic.range.start),
        document.offsetAt(diagnostic.range.end),
        expected,
        fixKindOf(diagnostic),
      )
    ) {
      return [];
    }
    const fixes = reportedFixes(document, diagnostic, startSceneMissingIn, projectRoot);
    const marker = tree && slashCommentFixOf(document, tree, diagnostic.range);
    return marker
      ? [
          ...fixes,
          quickFix(
            SLASH_COMMENT_FIX_TITLE,
            SLASH_COMMENT_FIX_DONE,
            document,
            diagnostic,
            [marker],
            !fixes.some((fix) => fix.isPreferred),
            expected ?? document.getText(diagnostic.range),
          ),
        ]
      : fixes;
  });
};

const reportedFixes = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
  startSceneMissingIn?: Tree,
  projectRoot?: string,
): CodeAction[] => {
  const property = propertyFixes(document, diagnostic);
  if (property) {
    return property;
  }
  const redefinition = redefinitionOf(diagnostic.data);
  if (redefinition) {
    return redefinitionFixes(document, diagnostic, redefinition);
  }
  const listed = listedLayoutOf(diagnostic.data);
  if (listed) {
    return fullPathFixes(document, diagnostic, listed);
  }
  const byMessage = QUICK_FIXES.get(messageOf(diagnostic));
  if (byMessage) {
    return byMessage(document, diagnostic, startSceneMissingIn);
  }
  if (diagnostic.source === TODO_NOTE_SOURCE) {
    return [
      quickFix("Remove the note", "Note removed.", document, diagnostic, [
        removeNote(document, diagnostic),
      ]),
    ];
  }
  const clauseWordKind = clauseWordKindFixOf(messageOf(diagnostic));
  if (clauseWordKind) {
    return clauseWordKindFixes(document, diagnostic, clauseWordKind);
  }
  const usingLine = usingLineFixOf(messageOf(diagnostic));
  if (usingLine) {
    return usingLineFixes(document, diagnostic, usingLine.transition);
  }
  const close = suggestionFixes(document, diagnostic);
  const missing = missingAssetOf(diagnostic.data);
  if (close.length > 0 || missing) {
    return [
      ...close,
      ...(missing ? [addAssetFix(diagnostic, missing, projectRoot)] : []),
    ];
  }
  return runQuickFixes(document, diagnostic);
};

const suggestionFixes = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
): CodeAction[] => {
  const { start } = diagnostic.range;
  const touchesWord = /\w$/.test(document.getText({ start: { line: start.line, character: 0 }, end: start }));
  return closeMatchesOf(diagnostic.data).map((match, at) =>
    quickFix(
      `Use ${match} instead`,
      `Changed to ${match}.`,
      document,
      diagnostic,
      [{ range: diagnostic.range, newText: touchesWord && /^\w/.test(match) ? ` ${match}` : match }],
      at === 0,
    ),
  );
};

const propertyFixes = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
): CodeAction[] | undefined => {
  if (redundantDeclareOf(diagnostic.data)) {
    const { start, end } = diagnostic.range;
    const rest = document.getText({ start: end, end: { line: end.line + 1, character: 0 } });
    const space = /^[ \t]*/.exec(rest)![0].length;
    return [
      quickFix("Remove `declare`", "Removed `declare`.", document, diagnostic, [
        { range: { start, end: { line: end.line, character: end.character + space } }, newText: "" },
      ]),
    ];
  }
  const unknown = unknownPropertyOf(diagnostic.data);
  if (!unknown) {
    return undefined;
  }
  const { declareBefore } = unknown;
  const name = document.offsetAt(diagnostic.range.start);
  const at = document.positionAt(name - (declareBefore?.length ?? 0));
  const ahead = document.getText({ start: { line: at.line, character: 0 }, end: at });
  const declared = `declare ${document.getText({ start: at, end: diagnostic.range.end })}`;
  return [
    ...suggestionFixes(document, diagnostic),
    ...(declareBefore !== undefined &&
    declared.startsWith(`declare ${declareBefore}`) &&
    !/\bdeclare\s+$/.test(ahead)
      ? [
          quickFix(
            `Write \`${declared}\``,
            `Changed to \`${declared}\`.`,
            document,
            diagnostic,
            [{ range: { start: at, end: at }, newText: "declare " }],
            unknown.suggestion === undefined,
          ),
        ]
      : []),
  ];
};

const redefinitionFixes = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
  redefinition: NonNullable<ReturnType<typeof redefinitionOf>>,
): CodeAction[] => {
  const edit = redefinitionEdit(redefinition, document.getText(), document.offsetAt(diagnostic.range.start));
  if (!edit) {
    return [];
  }
  const written = `${redefinition.write} ${document.getText(diagnostic.range)}`;
  return [
    quickFix(
      `Write \`${written}\``,
      `Changed to \`${written}\`.`,
      document,
      diagnostic,
      [
        {
          range: { start: document.positionAt(edit.from), end: document.positionAt(edit.to) },
          newText: edit.insert,
        },
      ],
    ),
  ];
};

const fullPathFixes = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
  { paths, before, after }: NonNullable<ReturnType<typeof listedLayoutOf>>,
): CodeAction[] => {
  const text = document.getText();
  const from = document.offsetAt(diagnostic.range.start);
  const to = document.offsetAt(diagnostic.range.end);
  if (from < before.length || !text.startsWith(before, from - before.length) || !text.startsWith(after, to)) {
    return [];
  }
  return paths.map((path, at) => {
    const newText = path.join(" to ");
    const written = `${before}${newText}${after}`;
    return quickFix(
      `Change to \`${written}\``,
      `Changed to \`${written}\`.`,
      document,
      diagnostic,
      [{ range: diagnostic.range, newText }],
      at === 0,
    );
  });
};

export const getDiagnosticActions = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
  startSceneMissingIn?: Tree,
  projectRoot?: string,
  tree?: Tree | null,
): DiagnosticAction[] =>
  getCodeActions(document, [diagnostic], startSceneMissingIn, projectRoot, tree).map((action) =>
    action.command
      ? {
          name: action.title,
          command: {
            command: action.command.command,
            arguments: action.command.arguments,
          },
        }
      : {
          name: action.title,
          ...(action.data as QuickFixData),
          changes: (action.edit?.changes?.[document.uri] ?? []).map((edit) => ({
            from: document.offsetAt(edit.range.start),
            to: document.offsetAt(edit.range.end),
            insert: edit.newText,
          })),
        },
  );

const addAssetFix = (
  diagnostic: ActionableDiagnostic,
  { name, type }: MissingAsset,
  root?: string,
): CodeAction => {
  const title = `Add ${name} to assets`;
  const asset: MissingAsset = root ? { name, type, root } : { name, type };
  return {
    title,
    kind: CodeActionKind.QuickFix,
    diagnostics: [diagnostic as Diagnostic],
    isPreferred: false,
    command: { title, command: ADD_ASSET_COMMAND, arguments: [asset] },
  };
};

const fixKindOf = (diagnostic: ActionableDiagnostic): FixKind | undefined =>
  diagnostic.source === TODO_NOTE_SOURCE
    ? "note"
    : closeMatchOf(diagnostic.data) ||
        unknownPropertyOf(diagnostic.data) ||
        redundantDeclareOf(diagnostic.data) ||
        redefinitionOf(diagnostic.data) ||
        listedLayoutOf(diagnostic.data)
      ? "name"
      : undefined;

const messageOf = (diagnostic: ActionableDiagnostic): string =>
  typeof diagnostic.message === "string"
    ? diagnostic.message
    : diagnostic.message.value;

const quickFix = (
  title: string,
  done: string,
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
  edits: TextEdit[],
  isPreferred = true,
  expect = expectedTextOf(diagnostic.data),
): CodeAction => {
  const kind = fixKindOf(diagnostic);
  const data: QuickFixData =
    expect === undefined
      ? { done }
      : kind === undefined
        ? { done, expect }
        : { done, expect, kind };
  return {
    title,
    kind: CodeActionKind.QuickFix,
    diagnostics: [diagnostic as Diagnostic],
    isPreferred,
    edit: { changes: { [document.uri]: edits } },
    data,
  };
};

const clauseWordKindFixes = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
  { name, word, written: writtenWord }: { name: string; word: string; written: string },
): CodeAction[] => {
  const { start } = diagnostic.range;
  const before = document.getText({ start: { line: start.line, character: 0 }, end: start });
  const written = /(?<![^ \t])([a-z]+)[ \t]+$/.exec(before);
  if (!written || written[1] !== writtenWord || document.getText(diagnostic.range) !== name) {
    return [];
  }
  const range = {
    start: { line: start.line, character: written.index },
    end: { line: start.line, character: written.index + written[1]!.length },
  };
  return [
    quickFix(`Write \`${word} ${name}\``, `Changed to \`${word} ${name}\`.`, document, diagnostic, [
      { range, newText: word },
    ]),
  ];
};

const usingLineFixes = (document: TextDocument, diagnostic: ActionableDiagnostic, transition: string): CodeAction[] => {
  const { end } = diagnostic.range;
  const rest = document.getText({ start: end, end: { line: end.line + 1, character: 0 } });
  const named = /^[ \t]+([^ \t\r\n\]]+)/.exec(rest)?.[1];
  if (document.getText(diagnostic.range) !== "with" || named !== transition) {
    return [];
  }
  return [
    quickFix(`Write \`using ${transition}\``, `Changed to \`using ${transition}\`.`, document, diagnostic, [
      { range: diagnostic.range, newText: "using" },
    ]),
  ];
};

const runQuickFixes = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
): CodeAction[] => {
  const message = messageOf(diagnostic);
  const operand = document.getText(diagnostic.range);
  const fixes = (choices: RunFix[], done?: string) =>
    choices.map(({ title, newText }) =>
      quickFix(
        title,
        done ?? `Changed to ${newText}.`,
        document,
        diagnostic,
        [{ range: diagnostic.range, newText }],
        choices.length === 1,
      ),
    );
  if (message === quotePathMessage(operand)) {
    return fixes(
      [{ title: "Quote the path", newText: `"${operand}"` }],
      "Path quoted.",
    );
  }
  if (operand && message === closeQuoteMessage(operand)) {
    return fixes(
      [{ title: "Close the quote", newText: operand + operand[0] }],
      "Quote closed.",
    );
  }
  return fixes(runFixesOf(diagnostic.data));
};

const removeNote = (
  document: TextDocument,
  diagnostic: ActionableDiagnostic,
): TextEdit => {
  const { start, end } = diagnostic.range;
  const before = document.getText({
    start: { line: start.line, character: 0 },
    end: start,
  });
  const lineEnd = document.positionAt(
    document.offsetAt({ line: end.line, character: Number.MAX_SAFE_INTEGER }),
  );
  if (!before.trim()) {
    return deleteLine(document, start.line);
  }
  return {
    range: {
      start: { line: start.line, character: before.trimEnd().length },
      end: lineEnd,
    },
    newText: "",
  };
};

const wrapInStartScene = (
  document: TextDocument,
  tree: Tree,
  diagnostic: ActionableDiagnostic,
): TextEdit | undefined => {
  const text = document.getText();
  const at = document.offsetAt(diagnostic.range.start);
  const run = runnableTopLevelRuns(topLevelNodes(tree), (from, to) => text.slice(from, to)).find(
    ({ from, to }) => from <= at && at < to,
  );
  if (!run) {
    return undefined;
  }
  const first = document.positionAt(run.from).line;
  const last = document.positionAt(
    run.from + text.slice(run.from, run.to).trimEnd().length,
  ).line;
  const lines = text.split(/\r?\n/);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const literal = (line: number) =>
    startsInsideString(tree, document.offsetAt({ line, character: 0 }));
  const indent = indentOf(lines, literal);
  const body = lines
    .slice(first, last + 1)
    .map((line, i) =>
      literal(first + i) ? line : line.trim() ? indent + line : "",
    );
  return {
    range: {
      start: { line: first, character: 0 },
      end: { line: last, character: lines[last]!.length },
    },
    newText: ["scene start", ...body, "end"].join(eol),
  };
};

const startsInsideString = (tree: Tree, at: number): boolean => {
  for (
    let node: SyntaxNode | null = tree.resolveInner(at, 1);
    node;
    node = node.parent
  ) {
    if (node.from < at && node.name.endsWith("String")) {
      return true;
    }
  }
  return false;
};

const indentOf = (
  lines: readonly string[],
  literal: (line: number) => boolean,
): string => {
  let spaces = 0;
  for (const [i, line] of lines.entries()) {
    const leading = /^[ \t]*/.exec(line)![0];
    if (!leading || !line.trim() || literal(i)) {
      continue;
    }
    if (leading.startsWith("\t")) {
      return "\t";
    }
    if (spaces === 0 || leading.length < spaces) {
      spaces = leading.length;
    }
  }
  return " ".repeat(spaces || 2);
};

const deleteLine = (document: TextDocument, line: number): TextEdit => {
  const start = document.offsetAt({ line, character: 0 });
  const next = document.offsetAt({ line: line + 1, character: 0 });
  const last = line >= document.lineCount - 1;
  const from =
    last && line > 0
      ? document.offsetAt({ line: line - 1, character: Number.MAX_SAFE_INTEGER })
      : start;
  return {
    range: { start: document.positionAt(from), end: document.positionAt(next) },
    newText: "",
  };
};
