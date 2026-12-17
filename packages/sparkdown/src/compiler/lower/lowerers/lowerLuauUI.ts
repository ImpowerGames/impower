import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { CompiledBlock } from "../../classes/annotators/CompilationAnnotator";
import type { SparkdownSyntaxNodeRef } from "../../types/SparkdownSyntaxNodeRef";
import type { LowerContext } from "../context";
import { findChildByName } from "../utils/alternatorArms";
import { parseStructBody } from "./lowerStructBody";
import { readStructBodyEntries } from "../utils/structBodyEntries";
import { buildSparkleBody, warnAt } from "./lowerSparkleBody";
import { TEMPLATE_TAG, TEMPLATED_TAGS } from "../../utils/layoutStreams";
import { validateSparkleBlocks } from "../utils/validateSparkleBlocks";
import { validateBlockStructure } from "../utils/validateBlockStructure";
import { ErrorType } from "../../../runtime/Error";
import { entryTemplateWarnings, type TemplateRoot } from "../../utils/entryTemplates";
import { propSpan } from "../../utils/propSpan";
import {
  type ComponentNode,
  type LayoutNode,
  type ScreenNode,
} from "../../types/SparkleNode";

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
      source: {
        fileName: null,
        filePath: ctx.filePath ?? null,
        startLineNumber: ctx.lineNumber(from) + 1,
        endLineNumber: ctx.lineNumber(to) + 1,
        startCharacterNumber: ctx.characterNumber(from) + 1,
        endCharacterNumber: ctx.characterNumber(to) + 1,
      },
      code: warning.code,
    });
  }
}

export function lowerLuauUI(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
  uiType: "layout" | "component",
): CompiledBlock {
  ctx.diagnostics?.push(...validateBlockStructure(nodeRef.node, ctx, uiType));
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
  const body = parseStructBody(readStructBodyEntries(contentNode, ctx), ctx, {
    elementKeys: true,
  });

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
  ctx.sparkleOwner = `${uiType}_${name}`;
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
  ctx.diagnostics?.push(...validateBlockStructure(nodeRef.node, ctx, "screen"));
  const nameNode = getDescendent("LuauDefineName", nodeRef.node);
  if (!nameNode) return { content: [] };
  const name = ctx.read(nameNode.from, nameNode.to).trim();
  if (!name) return { content: [] };

  const contentNode = findChildByName(nodeRef.node, "LuauScreen_content");
  const body = parseStructBody(readStructBodyEntries(contentNode, ctx), ctx, {
    elementKeys: true,
  });

  const struct: Record<string, unknown> = {
    $type: "screen",
    $name: name,
    ...body,
  };

  const savedOwner = ctx.sparkleOwner;
  ctx.sparkleOwner = `screen_${name}`;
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
