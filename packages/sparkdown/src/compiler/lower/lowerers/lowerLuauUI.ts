import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { amendModeOf } from "../../syntax/amendSyntax";
import { findChildByName } from "../../syntax/cstTraversal";
import type { CompiledBlock } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { parseStructBody, readStructBodyEntries } from "../sparkle/sparkleStructBody";
import { buildSparkleBody, warnAt } from "../sparkle/sparkleBody";
import { TEMPLATE_TAG, TEMPLATED_TAGS } from "../../syntax/layoutTree";
import { validateSparkleBlocks } from "../validation/validateSparkleStructure";
import { validateBlockStructure } from "../validation/validateBlockEnds";
import { makeSource } from "../weave/debugMetadata";
import { ErrorType } from "../../types/Error";
import { entryTemplateWarnings, type TemplateRoot } from "../../syntax/entryTemplates";
import { propSpan } from "../../syntax/styleSyntax";
import {
  type ComponentNode,
  type LayoutNode,
  type ScreenNode,
} from "../../types/sparkleTypes";

function collectFunctionParameterNames(
  node: SparkdownSyntaxNodeRef["node"],
  ctx: LowerContext,
): string[] {
  const names: string[] = [];
  const walk = (n: SyntaxNode) => {
    let c = n.firstChild;
    while (c) {
      if (c.name === "LuauFunctionParameter") {
        const text = ctx.read(c.from, c.to).trim();
        if (text) names.push(text);
      } else {
        walk(c);
      }
      c = c.nextSibling;
    }
  };
  walk(node);
  return names;
}

const sparkleOwnerOf = (node: SyntaxNode, kind: string, name: string, ctx: LowerContext): string => {
  const mode = amendModeOf(node, (from, to) => ctx.read(from, to));
  return `${mode ? `${mode}_` : ""}${kind}_${name}`;
};

function reportTemplateWarnings(root: TemplateRoot, ctx: LowerContext): void {
  const chunkFrom = ctx.chunkFrom ?? 0;
  for (const warning of entryTemplateWarnings(root)) {
    const span = propSpan(warning.at);
    if (!span) continue;
    const from = span.from + chunkFrom;
    const to = span.to + chunkFrom;
    ctx.diagnostics?.push({
      message: warning.message,
      severity: ErrorType.Warning,
      source: makeSource(from, to, ctx),
      code: warning.code,
    });
  }
}

export function lowerLuauUI(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
  uiType: "layout" | "component",
): CompiledBlock {
  ctx.diagnostics?.push(...validateBlockStructure(nodeRef.node, ctx));
  const nameNode = getDescendent("LuauDefineName", nodeRef.node);
  if (!nameNode) return { content: [] };
  const name = ctx.read(nameNode.from, nameNode.to).trim();
  if (!name) return { content: [] };
  if (uiType === "component" && (name === TEMPLATE_TAG || TEMPLATED_TAGS.has(name))) {
    warnAt(
      nameNode.from,
      nameNode.to,
      `\`${name}\` is a built-in element of streams and casts, so a component cannot be named \`${name}\`; this component is ignored.`,
      ctx,
    );
    return { content: [] };
  }

  const parentNode = getDescendent("LuauDefineParentName", nodeRef.node);
  const parent = parentNode
    ? ctx.read(parentNode.from, parentNode.to).trim()
    : "";

  const screenNode =
    uiType === "layout"
      ? getDescendent("LuauLayoutScreenName", nodeRef.node)
      : undefined;
  const screen = screenNode
    ? ctx.read(screenNode.from, screenNode.to).trim()
    : "";

  const params =
    uiType === "component" ? collectFunctionParameterNames(nodeRef.node, ctx) : [];

  const contentNode = findChildByName(
    nodeRef.node,
    `Luau${uiType === "layout" ? "Layout" : "Component"}_content`,
  );
  const body = parseStructBody(readStructBodyEntries(contentNode), ctx);

  const struct: Record<string, unknown> = {
    $type: uiType,
    $name: name,
    $recursive: true,
    ...(parent ? { $extends: parent } : {}),
    ...(screen ? { $screen: screen } : {}),
    ...body,
  };

  const savedLoopVars = ctx.sparkleLoopVars;
  const savedOwner = ctx.sparkleOwner;
  if (params.length > 0) {
    ctx.sparkleLoopVars = [...(savedLoopVars ?? []), ...params];
  }
  ctx.sparkleOwner = sparkleOwnerOf(nodeRef.node, uiType, name, ctx);
  const children = buildSparkleBody(contentNode, ctx);
  ctx.sparkleLoopVars = savedLoopVars;
  ctx.sparkleOwner = savedOwner;
  reportTemplateWarnings({ name, children }, ctx);
  const sparkle =
    uiType === "layout"
      ? {
          layouts: {
            [name]: {
              kind: "layout",
              name,
              ...(parent ? { extends: parent } : {}),
              ...(screen ? { screen } : {}),
              children,
            } satisfies LayoutNode,
          },
        }
      : {
          components: {
            [name]: {
              kind: "component",
              name,
              ...(parent ? { extends: parent } : {}),
              params,
              children,
            } satisfies ComponentNode,
          },
        };

  const structure = validateSparkleBlocks(contentNode, ctx);

  return {
    content: [],
    context: { [uiType]: { [name]: struct } },
    sparkle,
    ...(structure.length > 0 ? { diagnostics: structure } : {}),
  };
}

export function lowerLuauScreen(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  ctx.diagnostics?.push(...validateBlockStructure(nodeRef.node, ctx));
  const nameNode = getDescendent("LuauDefineName", nodeRef.node);
  if (!nameNode) return { content: [] };
  const name = ctx.read(nameNode.from, nameNode.to).trim();
  if (!name) return { content: [] };

  const contentNode = findChildByName(nodeRef.node, "LuauScreen_content");
  const body = parseStructBody(readStructBodyEntries(contentNode), ctx);

  const struct: Record<string, unknown> = {
    $type: "screen",
    $name: name,
    ...body,
  };

  const savedOwner = ctx.sparkleOwner;
  ctx.sparkleOwner = sparkleOwnerOf(nodeRef.node, "screen", name, ctx);
  ctx.sparkleInScreen = true;
  const children = buildSparkleBody(contentNode, ctx);
  ctx.sparkleInScreen = undefined;
  ctx.sparkleOwner = savedOwner;
  reportTemplateWarnings({ name, children }, ctx);

  const structure = validateSparkleBlocks(contentNode, ctx);

  return {
    content: [],
    context: { screen: { [name]: struct } },
    sparkle: {
      screens: {
        [name]: {
          kind: "screen",
          name,
          ...(children.length > 0 ? { children } : {}),
        } satisfies ScreenNode,
      },
    },
    ...(structure.length > 0 ? { diagnostics: structure } : {}),
  };
}
