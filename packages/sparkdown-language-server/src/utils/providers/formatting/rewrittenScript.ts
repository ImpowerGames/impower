import { ChangeSet } from "@codemirror/state";
import { type Position } from "vscode-languageserver";
import { linesToMove, withoutKeywordLines } from "../blockLineBreaks";
import { type FormattingScope, scopeThrough } from "./formattingScope";
import { type HeldScript, type Script } from "./heldScript";
import { findRewrites } from "./rewrites/findRewrites";
import { type OverlapReporter } from "./settleEdits";
import { type TextChange } from "./textChanges";

const MAX_REWRITE_PASSES = 8;

export interface FormatRequest {
  scope: FormattingScope;
  typedAt?: Position;
}

interface Step {
  onto: ChangeSet;
  changes: readonly TextChange[];
  movesLines: boolean;
}

interface Rewritten<T> {
  changes: ChangeSet;
  result: T;
}

function requestThrough(
  { scope, typedAt }: FormatRequest,
  held: HeldScript,
  { document }: Script,
  changes: ChangeSet,
): FormatRequest {
  if (changes.empty) return { scope, typedAt };
  return {
    scope: scopeThrough(scope, held.document, document, changes),
    typedAt: typedAt && document.positionAt(changes.mapPos(held.document.offsetAt(typedAt), -1)),
  };
}

const describeChange = ({ document }: Script, { from, to, insert }: TextChange): string =>
  JSON.stringify({ line: document.lineAt(from) + 1, offset: from, oldText: document.read(from, to), newText: insert });

function keepApart(script: Script, changes: readonly TextChange[], reportOverlap: OverlapReporter): TextChange[] {
  const kept: TextChange[] = [];
  for (const change of changes) {
    const last = kept.at(-1);
    if (last && change.from < last.to) {
      reportOverlap(`${describeChange(script, last)} overlaps with ${describeChange(script, change)}`);
    } else {
      kept.push(change);
    }
  }
  return kept;
}

export function readRewritten<T>(
  held: HeldScript,
  request: FormatRequest,
  reportOverlap: OverlapReporter,
  read: (script: Script, request: FormatRequest) => T,
): Rewritten<T> {
  let mayMoveLines = !request.typedAt;
  let step: Step = { onto: ChangeSet.empty(held.document.length), changes: [], movesLines: false };
  for (let pass = 0; ; pass += 1) {
    const { onto, changes, movesLines } = step;
    const applied = onto.compose(ChangeSet.of(changes, onto.newLength));
    const next = held.withChanges(applied, (script): Step | Rewritten<T> => {
      if (movesLines) {
        const kept = withoutKeywordLines(script.document, script.tree, changes);
        if (kept.length < changes.length) return { onto, changes: kept, movesLines };
      }
      const here = requestThrough(request, held, script, applied);
      const rewrites =
        pass < MAX_REWRITE_PASSES
          ? keepApart(script, findRewrites(script.document, script.tree, here.scope), reportOverlap)
          : [];
      if (rewrites.length > 0) return { onto: applied, changes: rewrites, movesLines: false };
      if (mayMoveLines) {
        mayMoveLines = false;
        const moves = linesToMove(script.document, script.tree, here.scope);
        if (moves.length > 0) return { onto: applied, changes: moves, movesLines: true };
      }
      return { changes: applied, result: read(script, here) };
    });
    if ("result" in next) return next;
    step = next;
  }
}
