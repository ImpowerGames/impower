import { readStoryTag, storyTagLevel } from "../../../display/storyTags";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { isLuauDocument } from "../../syntax/parser";
import { nodeNameSet } from "../../syntax/ruleNames";
import { DiagnosticSeverity, VALIDATION_CODE } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule, Outcome } from "../contracts";
import { childNamed, inPlainDefineParenKey } from "../viewReader";

const UNCLOSED_BLOCK_COMMENT_MESSAGE =
  "This comment is missing its closing `*/`. Without it, the rest of the script is read as part of this comment.";

const HEADER_CONTENT: ReadonlySet<string> = nodeNameSet(["Scene_content", "Branch_content"]);

const report = (
  message: string,
  from: number,
  to: number,
  severity: DiagnosticSeverity,
): Outcome => ({
  kind: "diagnostic",
  from,
  to,
  code: VALIDATION_CODE,
  severity,
  message: diagnosticMarkup(message),
});

export const STORY_TAG_SYNTAX: LocalSyntaxRule = {
  name: "storyTagSyntax",
  nodes: ["TextCommand"],
  check(node) {
    if (inPlainDefineParenKey(node)) return [];
    const content = node.text().slice(1, -1);
    const tag = readStoryTag(content);
    const problem = storyTagLevel(tag)?.problem;
    if (problem) {
      return [report(problem, node.from, node.to, DiagnosticSeverity.Warning)];
    }
    if (!tag.known) {
      const [, before, after] = /^([^:]*):(.*)$/s.exec(content) ?? [];
      const equalsForm =
        before !== undefined && readStoryTag(`${before}=${after}`).known
          ? `\n> A tag's value follows an equals sign: \`<${before}=${after}>\``
          : "";
      return [
        report(
          `Unknown tag \`<${content}>\`; the player removes it from the text and does nothing else${equalsForm}`,
          node.from,
          node.to,
          DiagnosticSeverity.Warning,
        ),
      ];
    }
    return [];
  },
};

export const UNCLOSED_BLOCK_COMMENT: LocalSyntaxRule = {
  name: "unclosedBlockComment",
  nodes: ["SparkdownBlockComment"],
  check(node) {
    if (inPlainDefineParenKey(node)) return [];
    if (childNamed(node, "SparkdownBlockComment_end")) return [];
    const begin = childNamed(node, "SparkdownBlockComment_begin");
    const opener = begin && childNamed(begin, "SparkdownBlockComment_begin_c2");
    return [
      report(
        UNCLOSED_BLOCK_COMMENT_MESSAGE,
        opener?.from ?? node.from,
        opener?.to ?? node.from + 2,
        DiagnosticSeverity.Error,
      ),
    ];
  },
};

export const HEADER_TRAILING_TEXT: LocalSyntaxRule = {
  name: "headerTrailingText",
  nodes: ["Unknown"],
  check(node, script) {
    if (inPlainDefineParenKey(node) || isLuauDocument(script.uri)) return [];
    const parentName = node.parent?.name ?? "";
    if (!HEADER_CONTENT.has(parentName)) return [];
    const raw = node.text();
    const from = node.from + (raw.length - raw.trimStart().length);
    const kind = parentName === "Scene_content" ? "scene" : "branch";
    return [
      report(
        `Unexpected text after the ${kind}'s header: \`${raw.trim()}\`. Only tags (\`# name\`) and a \`--\` comment can follow a ${kind}'s name and parameters on its line.`,
        from,
        node.to,
        DiagnosticSeverity.Error,
      ),
    ];
  },
};
