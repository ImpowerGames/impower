import { Reference, type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { innermostNodeAt, LocalBindings } from "@impower/sparkdown/src/compiler/syntax";
import { bodyDeclarationsOf } from "@impower/sparkdown/src/compiler/typecheck";
import { type Tree } from "@lezer/common";
import { SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";

const bindingSite = (
  bindings: LocalBindings,
  tree: Tree,
  document: SparkdownDocument,
  from: number,
  reference: Reference | undefined,
): number | null => {
  const at = from - (reference?.root ?? 0);
  if (reference?.usage === "divert") {
    const target = innermostNodeAt(tree, at);
    if (target.name === "DivertPartName") {
      return bindings.bindingAround(target, document.read(target.from, target.to), at);
    }
  }
  return bindings.bindingOf(at);
};

export const referenceBindings = (
  workspace: Pick<SparkdownLanguageServerWorkspace, "tree" | "document">,
) => {
  const bindings = new Map<string, { tree: Tree; document: SparkdownDocument; local: LocalBindings } | null>();
  return (uri: string, from: number, reference: Reference | undefined): string | undefined => {
    if (!bindings.has(uri)) {
      const tree = workspace.tree(uri);
      const document = workspace.document(uri);
      bindings.set(
        uri,
        tree && document
          ? { tree, document, local: new LocalBindings(tree, (a, b) => document.read(a, b), bodyDeclarationsOf(tree, () => document.getText())) }
          : null,
      );
    }
    const script = bindings.get(uri);
    const site = script && bindingSite(script.local, script.tree, script.document, from, reference);
    return site == null ? undefined : `${uri}\n${site}`;
  };
};
