import { own } from "@impower/sparkdown/src/morph/own";
import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { BodyNode, ElementNode } from "@impower/sparkdown/src/compiler/types";
import { BUILT_IN_LAYOUTS, componentBody, controlFlowBodies, foldLayoutTree, layoutListsOf, layoutPathsTo, layoutVariantLimits, lineNames, OWN_LAYOUTS, variantLayoutKinds } from "@impower/sparkdown/src/compiler/syntax";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import { MarkupKind, type Hover, type Position } from "vscode-languageserver";
import { BOX_GIVES_WAY, listed, VARIANTS_GUIDE } from "./variantPropHelp";

const LAYOUTS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Layouts.md#61-the-main-layout";

const BUILT_IN_KINDS: ReadonlyMap<string, string> = new Map([
  ["dialogue", "A dialogue line"],
  ["action", "An action line"],
  ["title", "A title (`^:`)"],
  ["heading", "A scene heading (`$:`)"],
  ["transitional", "A transition (`%:`)"],
  ["choices", "A menu"],
]);

const MENU_LAYOUT = "choices";

const TEXT_BOX = "textbox";

const TEXT_TAGS: ReadonlySet<string> = new Set(["text", "stroke"]);

type Components = NonNullable<NonNullable<SparkProgram["sparkle"]>["components"]>;

const holdsText = (nodes: readonly BodyNode[] | undefined, components: Components, inside: readonly string[] = []): boolean =>
  (nodes ?? []).some((node) => {
    if (node.kind !== "element") {
      return (node.kind === "if" || node.kind === "match" || node.kind === "for") && controlFlowBodies(node).some((body) => holdsText(body, components, inside));
    }
    const component = !inside.includes(node.tag) && Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
    return TEXT_TAGS.has(node.tag) || (component !== undefined && holdsText(componentBody(component, node), components, [...inside, node.tag]));
  });

const takesText = (node: ElementNode, components: Components): boolean =>
  !node.children?.length || holdsText(node.children, components);

const namedAfterKind = (program: SparkProgram | undefined, name: string): boolean => {
  if (BUILT_IN_KINDS.has(name)) {
    return true;
  }
  const layout = own(program?.sparkle?.layouts, name);
  if (!program || !layout || OWN_LAYOUTS.has(name)) {
    return false;
  }
  const components = program.sparkle?.components ?? {};
  return foldLayoutTree(program.sparkle, name, ({ node, around }) => lineNames(node, around).includes(name) && takesText(node, components), "some");
};

const layoutAround = (program: SparkProgram | undefined, name: string): string | undefined => {
  const lists = layoutListsOf(program);
  const paths = layoutPathsTo(name, lists);
  const path = paths.find((names) => names.slice(0, -1).includes(TEXT_BOX)) ?? paths[0];
  return path?.[0];
};

const keptOpen = (opened: string): string =>
  `\`[[open ${opened}]]\` keeps it open until \`[[close ${opened}]]\``;

const whenNoneTakesIt = (name: string, around: string | undefined): string =>
  `When no open layout does, the line opens ${around ? `\`${around}\` with \`${name}\` in it` : `\`${name}\``}.`;

const closesAfterLine = (name: string, around: string | undefined): string =>
  `${around ? `\`${around}\` then` : "It then"} closes when the next line goes to a different layout, or at a beat that shows no text. ${keptOpen(around ?? name)}, and the next line opens it again after that.`;

export const kindLayoutDocumentation = (name: string, around?: string): string => {
  if (name === MENU_LAYOUT) {
    return [
      `\`choices\` opens by itself${around ? `, inside \`${around}\`,` : ""} when a menu comes up and no open layout holds its option buttons, the elements named \`choice\`. The line that asks the question stays in its own layout.`,
      `${around ? `\`${around}\`` : "It"} closes when an option is picked. ${keptOpen(around ?? name)}, and the next menu opens it again after that.`,
      `[Layouts](${LAYOUTS_GUIDE})`,
    ].join("\n\n");
  }
  const line = BUILT_IN_KINDS.get(name) ?? `A line written with \`@${name}:\``;
  return [
    `\`${name}\` is named after a kind of text, so it opens by itself. ${line} goes to every open layout that holds an element named \`${name}\` or lists \`${name}\` in its \`slot\`, and the \`slot\` turns to \`${name}\`. ${whenNoneTakesIt(name, around)} A \`content\` that takes the kind counts as an element named \`${name}\`.`,
    closesAfterLine(name, around),
    `[Layouts](${LAYOUTS_GUIDE})`,
  ].join("\n\n");
};

interface LabelledKind {
  kind: string;
  variants: string[];
}

const labelledKinds = (program: SparkProgram | undefined, name: string): LabelledKind[] => {
  const variants = [...new Set(layoutVariantLimits(program?.sparkle, name).map(({ variant }) => variant))];
  const claims = variants.map((variant) => ({ variant, kinds: variantLayoutKinds(program?.sparkle, name, variant) }));
  const claimed = [...new Set(claims.flatMap(({ kinds }) => kinds))];
  const builtIn = claimed.filter((kind) => BUILT_IN_KINDS.has(kind));
  return (builtIn.length > 0 ? builtIn : claimed).map((kind) => ({
    kind,
    variants: claims.filter(({ kinds }) => kinds.includes(kind)).map(({ variant }) => variant),
  }));
};

const labelledLayoutDocumentation = (name: string, claims: readonly LabelledKind[], around?: string): string => {
  const lines = claims.map(({ kind, variants }) => `a ${listed(variants)} line written to \`${kind}\``);
  const spoken = claims.find(({ kind }) => kind === "dialogue")?.variants[0];
  const example = spoken ? `, as \`BUNNY [${spoken}]:\` writes a \`${spoken}\` line to \`dialogue\`` : "";
  return [
    `\`${name}\` opens by itself for ${lines.join(" and for ")}${example}. The line goes to every layout you opened that holds an element for it or lists \`${name}\` in its \`slot\`, and the \`slot\` turns to \`${name}\`. ${whenNoneTakesIt(name, around)}${BUILT_IN_LAYOUTS.has(name) ? "" : ` ${BOX_GIVES_WAY}`}`,
    closesAfterLine(name, around),
    `[Variants](${VARIANTS_GUIDE})`,
  ].join("\n\n");
};

export const kindLayoutText = (program: SparkProgram | undefined, name: string): string | undefined => {
  if (namedAfterKind(program, name)) {
    return kindLayoutDocumentation(name, layoutAround(program, name));
  }
  const claims = labelledKinds(program, name);
  return claims.length > 0 ? labelledLayoutDocumentation(name, claims, layoutAround(program, name)) : undefined;
};

export const getKindLayoutHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const name = stack.find((node) => node.name === "LuauDefineName");
  if (!name || !stack.some((node) => node.name === "LuauLayoutNameHeader")) {
    return null;
  }
  const value = kindLayoutText(program, document.read(name.from, name.to).trim());
  if (!value) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value },
    range: document.range(name.from, name.to),
  };
};
