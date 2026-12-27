import { type RangeCursor } from "@codemirror/state";
import { type Reference, type SparkdownAnnotation } from "@impower/sparkdown/src/compiler/documents";
import { flowBlockHolding, innermostNodeAt } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";

export type ReferencesWorkspace = Pick<SparkdownLanguageServerWorkspace, "document" | "annotations" | "tree">;

export const walkReferences = (
  workspace: ReferencesWorkspace,
  uri: string,
  visit: (r: RangeCursor<SparkdownAnnotation<Reference>>, flowPath: readonly string[]) => void,
): void => {
  const document = workspace.document(uri);
  const annotations = workspace.annotations(uri);
  const tree = workspace.tree(uri);
  if (!document || !annotations || !tree) {
    return;
  }
  const open: { to: number; path: readonly string[] }[] = [];
  const r = annotations.references.iter();
  while (r.value) {
    while (open.length && open.at(-1)!.to <= r.from) {
      open.pop();
    }
    const path = open.at(-1)?.path ?? [];
    visit(r, path);
    const { declaration } = r.value.type;
    if (declaration === "scene" || declaration === "branch") {
      const block = flowBlockHolding(innermostNodeAt(tree, r.from));
      if (block) {
        open.push({ to: block.to, path: [...path, document.read(r.from, r.to)] });
      }
    }
    r.next();
  }
};
