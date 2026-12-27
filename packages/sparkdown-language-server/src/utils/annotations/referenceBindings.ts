import { Reference } from "@impower/sparkdown/src/compiler/documents";
import { innermostNodeAt, LocalBindings } from "@impower/sparkdown/src/compiler/syntax";
import { bodyDeclarationsOf } from "@impower/sparkdown/src/compiler/typecheck";
import { type Tree } from "@lezer/common";
import { SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";

const bindingSite = (
  bindings: LocalBindings,
  tree: Tree,
  from: number,
  reference: Reference | undefined,
): number | null => {
  if (reference?.usage === "divert") {
    const target = innermostNodeAt(tree, from);
    if (target.name === "DivertPartName") {
      const path = reference.symbolIds!.at(-1)!;
      return path.includes(".") ? null : bindings.bindingAround(target, path, from);
    }
  }
  return bindings.bindingOf(from - (reference?.root ?? 0));
};

export const referenceBindings = (
  workspace: Pick<SparkdownLanguageServerWorkspace, "tree" | "document">,
) => {
  const bindings = new Map<string, { tree: Tree; local: LocalBindings } | null>();
  return (uri: string, from: number, reference: Reference | undefined): string | undefined => {
    if (!bindings.has(uri)) {
      const tree = workspace.tree(uri);
      const document = workspace.document(uri);
      bindings.set(
        uri,
        tree && document
          ? { tree, local: new LocalBindings(tree, (a, b) => document.read(a, b), bodyDeclarationsOf(tree, () => document.getText())) }
          : null,
      );
    }
    const script = bindings.get(uri);
    const site = script && bindingSite(script.local, script.tree, from, reference);
    return site == null ? undefined : `${uri}\n${site}`;
  };
};
