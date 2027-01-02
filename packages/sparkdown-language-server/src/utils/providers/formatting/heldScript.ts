import {
  documentString,
  documentText,
  type SparkdownAnnotations,
  SparkdownCombinedAnnotator,
  SparkdownDocument,
} from "@impower/sparkdown/src/compiler/documents";
import { noteTreeEdit, sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { parseSpeculatively } from "@impower/textmate-grammar-tree/src/tree/utils/parseSpeculatively";
import { ChangeSet, type Text } from "@codemirror/state";
import { type ChangedRange, Tree } from "@lezer/common";

export interface Script {
  document: SparkdownDocument;
  tree: Tree;
  annotations: () => SparkdownAnnotations;
}

function spanOf(changes: ChangeSet): ChangedRange {
  let span: ChangedRange | undefined;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    span = { fromA: span?.fromA ?? fromA, toA, fromB: span?.fromB ?? fromB, toB };
  });
  return span ?? { fromA: 0, toA: 0, fromB: 0, toB: 0 };
}

export class HeldScript {
  protected _text?: Text;

  constructor(
    readonly document: SparkdownDocument,
    protected readonly tree: Tree,
    protected readonly annotator: SparkdownCombinedAnnotator,
  ) {}

  protected get text(): Text {
    return (this._text ??= documentText(this.document.getText()));
  }

  withChanges<T>(changes: ChangeSet, read: (script: Script) => T): T {
    const { document, tree, annotator } = this;
    if (changes.empty) return read({ document, tree, annotations: () => annotator.get() });
    const text = changes.apply(this.text);
    const source = documentString(text);
    const span = spanOf(changes);
    const changed = new SparkdownDocument(document.uri, document.languageId, document.version, source);
    const annotate = (changedTree: Tree): SparkdownAnnotations => {
      noteTreeEdit(tree, changedTree, span);
      const fork = new SparkdownCombinedAnnotator();
      fork.current.formatting.restore(annotator.current.formatting.snapshot());
      fork.update(
        changedTree,
        text,
        [{ from: span.fromA, to: span.toA, insert: source.slice(span.fromB, span.toB) }],
        Math.max(changedTree.length, document.length, source.length),
        new Set(["formatting"]),
        document.uri,
      );
      return fork.get();
    };
    return parseSpeculatively(sharedSparkdownParser(document.uri), tree, span, source, (changedTree) => {
      let annotations: SparkdownAnnotations | undefined;
      return read({
        document: changed,
        tree: changedTree,
        annotations: () => (annotations ??= annotate(changedTree)),
      });
    });
  }
}
