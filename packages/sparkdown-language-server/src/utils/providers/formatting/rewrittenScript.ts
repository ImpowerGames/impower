import { ChangeSet } from "@codemirror/state";
import { type Position, type TextEdit } from "vscode-languageserver";
import { linesToMove, withoutKeywordLines } from "../blockLineBreaks";
import { type FormattingScope, scopeThrough } from "./formattingScope";
import { type HeldScript, type Script } from "./heldScript";
import { findRewrites } from "./rewrites/findRewrites";
import { type OverlapReporter } from "./settleEdits";
import { changesOfEdits, editsOfChanges, type TextChange } from "./textChanges";

const MAX_REWRITE_PASSES = 8;

export interface FormatRequest {
  scope: FormattingScope;
  typedAt?: Position;
}

type Stage = "rewrite" | "move" | "checkMoved";

interface Step {
  stage: Stage;
  onto: ChangeSet;
  changes: readonly TextChange[];
}

interface Formatted {
  edits: TextEdit[];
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

const applying = (onto: ChangeSet, changes: readonly TextChange[]): ChangeSet =>
  onto.compose(ChangeSet.of(changes, onto.newLength, "\n"));

export function formatRewritten(
  held: HeldScript,
  request: FormatRequest,
  reportOverlap: OverlapReporter,
  space: (script: Script, request: FormatRequest) => TextEdit[],
): TextEdit[] {
  let mayMoveLines = !request.typedAt;
  let step: Step = { stage: "rewrite", onto: ChangeSet.empty(held.document.length), changes: [] };
  for (let pass = 0; ; pass += 1) {
    const { stage, onto, changes } = step;
    const applied = applying(onto, changes);
    const next = held.withChanges(applied, (script): Step | Formatted => {
      const { document, tree } = script;
      const here = requestThrough(request, held, script, applied);
      if (stage === "move") {
        const moves = linesToMove(document, tree, here.scope);
        return moves.length > 0
          ? { stage: "checkMoved", onto: applied, changes: moves }
          : { edits: editsOfChanges(held.document, applied) };
      }
      if (stage === "checkMoved") {
        const kept = withoutKeywordLines(document, tree, changes);
        if (kept.length < changes.length) return { stage, onto, changes: kept };
      }
      const rewrites =
        pass < MAX_REWRITE_PASSES ? keepApart(script, findRewrites(document, tree, here.scope), reportOverlap) : [];
      if (rewrites.length > 0) return { stage: "rewrite", onto: applied, changes: rewrites };
      const edits = space(script, here);
      const spacing = changesOfEdits(document, edits);
      if (mayMoveLines) {
        mayMoveLines = false;
        const moves = linesToMove(document, tree, here.scope);
        if (moves.length > 0) {
          return spacing.length > 0
            ? { stage: "move", onto: applied, changes: spacing }
            : { stage: "checkMoved", onto: applied, changes: moves };
        }
      }
      return { edits: applied.empty ? edits : editsOfChanges(held.document, applying(applied, spacing)) };
    });
    if ("edits" in next) return next.edits;
    step = next;
  }
}
