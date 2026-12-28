import {
  EFFECT_TAGS,
  hasColonTagSyntax,
  hasUnreadTagSyntax,
  readStoryTag,
} from "../../../display/storyTags";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import type { NodeView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { statementReader } from "../viewReader";
import diagnostics from "./storyTags.diagnostics.ts";

export const STORY_TAGS: StatementValidator<NodeView> = {
  name: "storyTags",
  items: { nodes: ["TextCommand"] },
  check(node, read) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    const content = node.text().slice(1, -1);
    if (
      hasColonTagSyntax(content) ||
      hasUnreadTagSyntax(content) ||
      readStoryTag(content).known
    ) {
      return [];
    }
    const effectNames = { has: (name: string) => read.has("texteffect", name) };
    const tag = readStoryTag(content, effectNames);
    if (tag.known && tag.effect && !EFFECT_TAGS.includes(tag.name) && tag.argument !== undefined) {
      const eqIndex = content.indexOf("=");
      const from = eqIndex >= 0 ? node.from + 1 + eqIndex : node.from;
      const to = eqIndex >= 0 ? node.to - 1 : node.to;
      const diagnostic = tag.closes ? diagnostics["ignored-closing-tag-value"] : diagnostics["ignored-tag-value"];
      return [validationDiagnostic(report(diagnostic, { tag: tag.name, value: tag.argument }), from, to)];
    }
    if (!tag.known) {
      return [validationDiagnostic(report(diagnostics["unknown-tag"], { tag: content }), node.from, node.to)];
    }
    return [];
  },
};
