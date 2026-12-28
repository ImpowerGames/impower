import {
  hasColonTagSyntax,
  hasUnreadTagSyntax,
  readStoryTag,
  storyTagLevel,
} from "../../../display/storyTags";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { isLuauDocument } from "../../syntax/parser";
import { findExplicitChild, nodeNameSet } from "../../syntax/ruleNames";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule } from "../contracts";
import storyTagDiagnostics from "../statement/storyTags.diagnostics.ts";
import { statementReader } from "../viewReader";
import { validationDiagnostic } from "./validationOutcome";

const UNCLOSED_BLOCK_COMMENT_MESSAGE =
  "This comment is missing its closing `*/`. Without it, the rest of the script is read as part of this comment.";

const UNCLOSED_FRONT_MATTER_MESSAGE =
  "This front matter is missing its closing `---`. Without it, the rest of the script is read as part of this front matter.";

const HEADER_CONTENT: ReadonlySet<string> = nodeNameSet(["Scene_content", "Branch_content"]);

export const STORY_TAG_SYNTAX: LocalSyntaxRule = {
  name: "storyTagSyntax",
  nodes: ["TextCommand"],
  check(node) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    const content = node.text().slice(1, -1);
    const tag = readStoryTag(content);
    const problem = storyTagLevel(tag)?.problem;
    if (problem) {
      return [validationDiagnostic(problem, node.from, node.to, DiagnosticSeverity.Warning)];
    }
    if (!tag.known && (hasColonTagSyntax(content) || hasUnreadTagSyntax(content))) {
      const [, before, after] = /^([^:]*):(.*)$/s.exec(content) ?? [];
      const equalsForm = `${before}=${after}`;
      const unknown =
        before !== undefined && readStoryTag(equalsForm).known
          ? report(storyTagDiagnostics["colon-before-tag-value"], { tag: content, tag_equals: equalsForm })
          : report(storyTagDiagnostics["unknown-tag"], { tag: content });
      return [validationDiagnostic(unknown, node.from, node.to)];
    }
    return [];
  },
};

export const UNCLOSED_BLOCK_COMMENT: LocalSyntaxRule = {
  name: "unclosedBlockComment",
  nodes: ["SparkdownBlockComment"],
  check(node) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    if (findExplicitChild(node, "SparkdownBlockComment_end")) return [];
    const begin = findExplicitChild(node, "SparkdownBlockComment_begin");
    const opener = begin && findExplicitChild(begin, "SparkdownBlockComment_begin_c2");
    return [
      validationDiagnostic(
        UNCLOSED_BLOCK_COMMENT_MESSAGE,
        opener?.from ?? node.from,
        opener?.to ?? node.from + 2,
        DiagnosticSeverity.Error,
      ),
    ];
  },
};

export const UNCLOSED_FRONT_MATTER: LocalSyntaxRule = {
  name: "unclosedFrontMatter",
  nodes: ["FrontMatter"],
  check(node) {
    if (findExplicitChild(node, "FrontMatter_end")) return [];
    const begin = findExplicitChild(node, "FrontMatter_begin");
    const dashes = begin && findExplicitChild(begin, "FrontMatter_begin_c1");
    return [
      validationDiagnostic(
        UNCLOSED_FRONT_MATTER_MESSAGE,
        dashes?.from ?? node.from,
        dashes?.to ?? node.from + 3,
        DiagnosticSeverity.Error,
      ),
    ];
  },
};

export const HEADER_TRAILING_TEXT: LocalSyntaxRule = {
  name: "headerTrailingText",
  nodes: ["Unknown"],
  check(node, script) {
    if (inPlainDefineKey(node, statementReader(node)) || isLuauDocument(script.uri)) return [];
    const parentName = node.parent?.name ?? "";
    if (!HEADER_CONTENT.has(parentName)) return [];
    const raw = node.text();
    const from = node.from + (raw.length - raw.trimStart().length);
    const kind = parentName === "Scene_content" ? "scene" : "branch";
    return [
      validationDiagnostic(
        `Unexpected text after the ${kind}'s header: \`${raw.trim()}\`. Only tags (\`# name\`) and a \`--\` comment can follow a ${kind}'s name and parameters on its line.`,
        from,
        node.to,
        DiagnosticSeverity.Error,
      ),
    ];
  },
};
