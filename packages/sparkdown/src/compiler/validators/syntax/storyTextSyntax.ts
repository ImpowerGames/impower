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
import type { LocalSyntaxRule } from "../contracts";
import storyTagDiagnostics from "../statement/storyTags.diagnostics.ts";
import { statementReader } from "../viewReader";
import diagnostics from "./storyTextSyntax.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const HEADER_CONTENT: ReadonlySet<string> = nodeNameSet(["Scene_content", "Branch_content"]);

export const STORY_TAG_SYNTAX: LocalSyntaxRule = {
  name: "storyTagSyntax",
  nodes: ["TextCommand"],
  check(node) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    const content = node.text().slice(1, -1);
    const tag = readStoryTag(content);
    const refused = storyTagLevel(tag)?.refused;
    if (refused) {
      const { value, least, inclusive, fallback } = refused;
      const entry = diagnostics[inclusive ? "low-tag-level" : "zero-tag-level"];
      return [validationDiagnostic(report(entry, { tag: tag.name, least, value, fallback }), node.from, node.to)];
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
        report(diagnostics["unclosed-block-comment"]),
        opener?.from ?? node.from,
        opener?.to ?? node.from + 2,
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
        report(diagnostics["unclosed-front-matter"]),
        dashes?.from ?? node.from,
        dashes?.to ?? node.from + 3,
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
    const keyword = parentName === "Scene_content" ? "scene" : "branch";
    return [validationDiagnostic(report(diagnostics["text-after-header"], { keyword, text: raw.trim() }), from, node.to)];
  },
};
