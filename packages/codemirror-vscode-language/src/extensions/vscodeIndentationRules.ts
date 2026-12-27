import {
  getIndentUnit,
  indentService,
  indentString,
} from "@codemirror/language";
import { countColumn, EditorState, type Extension } from "@codemirror/state";
import { type LanguageReader } from "@impower/textmate-grammar-tree/src/tree/utils/createLanguageReader";

import { VSCodeConfigDefinition } from "../types/VSCodeConfigDefinition";
import { languageAt, languageRunAt } from "../utils/languageAt";

const INDENT_REGEX = /([ \t]*)/;

interface IndentationPatterns {
  increase?: RegExp;
  decrease?: RegExp;
  indentNextLine?: RegExp;
  unIndentedLine?: RegExp;
  openBrackets: string[];
}

const patternsOf = (
  config: VSCodeConfigDefinition | undefined,
): IndentationPatterns => {
  const rules = config?.indentationRules;
  return {
    openBrackets: (config?.brackets ?? []).flatMap(([open]) =>
      open ? [open] : [],
    ),
    ...(rules?.increaseIndentPattern
      ? { increase: new RegExp(rules.increaseIndentPattern) }
      : {}),
    ...(rules?.decreaseIndentPattern
      ? { decrease: new RegExp(rules.decreaseIndentPattern) }
      : {}),
    ...(rules?.indentNextLinePattern
      ? { indentNextLine: new RegExp(rules.indentNextLinePattern) }
      : {}),
    ...(rules?.unIndentedLinePattern
      ? { unIndentedLine: new RegExp(rules.unIndentedLinePattern) }
      : {}),
  };
};

const closingLineIndent = (
  state: EditorState,
  lineNumber: number,
  patternsAt: (pos: number) => IndentationPatterns,
): number => {
  const matches = (
    kind: "increase" | "decrease" | "indentNextLine" | "unIndentedLine",
    number: number,
  ): boolean => {
    const { from, text } = state.doc.line(number);
    return patternsAt(from)[kind]?.test(text) ?? false;
  };
  const indentOf = (number: number): number =>
    countColumn(
      state.doc.line(number).text.match(INDENT_REGEX)?.[0] ?? "",
      state.tabSize,
    );
  const outdented = (columns: number): number => {
    const unit = getIndentUnit(state);
    return Math.max(0, (Math.ceil(columns / unit) - 1) * unit);
  };

  let nearest = lineNumber - 1;
  while (
    nearest > 0 &&
    (!/\S/.test(state.doc.line(nearest).text) ||
      matches("unIndentedLine", nearest))
  ) {
    nearest--;
  }
  if (nearest === 0) {
    return 0;
  }

  for (let number = nearest; number > 0; number--) {
    if (matches("increase", number)) {
      return indentOf(number);
    }
    if (matches("indentNextLine", number)) {
      if (number === nearest) {
        return indentOf(number);
      }
      let first = number;
      while (first > 1 && matches("indentNextLine", first - 1)) {
        first--;
      }
      return outdented(indentOf(first));
    }
    if (matches("decrease", number)) {
      return outdented(indentOf(number));
    }
  }
  return outdented(indentOf(1));
};

export const vscodeIndentationRules = (
  reader: LanguageReader,
  documentLanguage: string,
  configs: Readonly<Record<string, VSCodeConfigDefinition>>,
): Extension => {
  const patternsByLanguage = new Map(
    Object.entries(configs).map(([language, config]) => [
      language,
      patternsOf(config),
    ]),
  );
  const patternsFor = (language: string): IndentationPatterns =>
    patternsByLanguage.get(language) ??
    patternsByLanguage.get(documentLanguage) ?? { openBrackets: [] };

  const service = indentService.of((context, pos) => {
    const state = context.state;
    const run = languageRunAt(reader, state, pos, documentLanguage);
    const { increase, decrease, openBrackets } = patternsFor(run.language);

    const currentLine = state.doc.lineAt(pos);
    const lineTextBeforeCursor = state.sliceDoc(
      run.differsFromLineStart ? run.from : currentLine.from,
      pos,
    );
    const lineTextAfterCursor = state.sliceDoc(pos, Math.max(pos, run.to));

    const prevIndentSize =
      currentLine.text.match(INDENT_REGEX)?.[0].length ?? 0;

    let newIndentSize = prevIndentSize;

    const nextLine =
      currentLine.number < state.doc.lines
        ? state.doc.line(currentLine.number + 1)
        : currentLine;
    const inheritsIntoNextLine =
      context.simulatedBreak !== pos ||
      languageAt(reader, state, nextLine.from, documentLanguage) ===
        languageAt(reader, state, currentLine.from, documentLanguage);

    const isIncrease = inheritsIntoNextLine
      ? (increase?.test(lineTextBeforeCursor) ?? false)
      : openBrackets.some((open) =>
          lineTextBeforeCursor.trimEnd().endsWith(open),
        );
    if (isIncrease) {
      newIndentSize += context.unit;
    }

    const isDecrease = decrease?.test(lineTextAfterCursor) ?? false;
    if (isDecrease) {
      newIndentSize -= context.unit;
    }

    if (isIncrease || isDecrease) {
      return Math.max(0, newIndentSize);
    }

    return null;
  });

  const outdentOnInput = EditorState.transactionFilter.of((tr) => {
    const isCompletion = tr.isUserEvent("input.complete");
    if (!tr.docChanged || (!isCompletion && !tr.isUserEvent("input.type"))) {
      return tr;
    }
    const state = tr.startState;
    const changes = new Map<number, { from: number; to: number; insert: string }>();
    tr.changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
      if (inserted.lines > 1) {
        return;
      }
      const oldLine = state.doc.lineAt(fromA);
      const newLine = tr.newDoc.lineAt(fromB);
      const run = languageRunAt(reader, state, fromA, documentLanguage);
      const { decrease } = patternsFor(run.language);
      if (!decrease || run.differsFromLineStart) {
        return;
      }
      const textAround = isCompletion
        ? oldLine.text
        : state.sliceDoc(oldLine.from, fromA) +
          state.sliceDoc(toA, state.doc.lineAt(toA).to);
      if (decrease.test(textAround) || !decrease.test(newLine.text)) {
        return;
      }
      const columns = closingLineIndent(state, oldLine.number, (pos) =>
        patternsFor(languageAt(reader, state, pos, documentLanguage)),
      );
      const current = newLine.text.match(INDENT_REGEX)?.[0] ?? "";
      const insert = indentString(state, columns);
      if (current !== insert) {
        changes.set(newLine.from, {
          from: newLine.from,
          to: newLine.from + current.length,
          insert,
        });
      }
    });
    return changes.size > 0
      ? [tr, { changes: [...changes.values()], sequential: true }]
      : tr;
  });

  return [service, outdentOnInput];
};
