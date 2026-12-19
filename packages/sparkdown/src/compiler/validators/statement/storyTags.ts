import {
  EFFECT_TAGS,
  hasColonTagSyntax,
  hasUnreadTagSyntax,
  readStoryTag,
} from "../../../display/storyTags";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { statementReader } from "../viewReader";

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
      const message = tag.closes
        ? `Closing effect tag \`</${tag.name}>\` takes no value; the player ignores \`=${tag.argument}\``
        : `Effect tag \`<${tag.name}>\` takes no value; the player ignores \`=${tag.argument}\` and plays \`<${tag.name}>\``;
      return [
        validationDiagnostic(
          message,
          from,
          to,
          DiagnosticSeverity.Warning,
        ),
      ];
    }
    if (!tag.known) {
      return [
        validationDiagnostic(
          `Unknown tag \`<${content}>\`; the player removes it from the text and does nothing else`,
          node.from,
          node.to,
          DiagnosticSeverity.Warning,
        ),
      ];
    }
    return [];
  },
};
