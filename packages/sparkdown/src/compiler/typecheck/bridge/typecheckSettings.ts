import type { Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { amendRejection } from "../../syntax/amendHeaders";
import { amendModeOf } from "../../syntax/amendSyntax";
import { frontMatterValueText, withoutClosedFrontMatterComments } from "../../syntax/codeComments";
import { topLevelNodes } from "../../syntax/cstTraversal";
import { goesOnPastComment, startsFrontMatterField } from "../../syntax/frontMatterSyntax";
import { defineMemberContent, defineKindNode, propertyAssignment } from "../../syntax/defineSyntax";

export interface TypecheckSetting {
  value: string;
  from: number;
  to: number;
}

type Read = (from: number, to: number) => string;

function descendant<N extends SyntaxNodeLike>(node: N, name: string): N | undefined {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name === name) return c as N;
    const found = descendant(c as N, name);
    if (found) return found;
  }
  return undefined;
}

function descendants<N extends SyntaxNodeLike>(node: N, name: string, found: N[] = []): N[] {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name === name) found.push(c as N);
    else descendants(c as N, name, found);
  }
  return found;
}

function trimmed(read: Read, from: number, to: number): TypecheckSetting {
  const text = read(from, to);
  const start = text.length - text.trimStart().length;
  const value = text.trim();
  return { value, from: from + start, to: from + start + value.length };
}

export function frontMatterTypecheckSetting(tree: Tree, read: Read): TypecheckSetting | undefined {
  for (const node of topLevelNodes(tree)) {
    if (node.name !== "FrontMatter") continue;
    const setting = frontMatterSetting(node, read);
    if (setting) return setting;
  }
  return undefined;
}

export function frontMatterSetting(frontMatter: SyntaxNodeLike, read: Read): TypecheckSetting | undefined {
  for (const field of descendants(frontMatter, "FrontMatterField")) {
    const begin = descendant(field, "FrontMatterField_begin");
    if (!begin || !startsFrontMatterField(read(begin.from, begin.to))) continue;
    const keyword = descendant(field, "FrontMatterFieldKeyword");
    if (!keyword || read(keyword.from, keyword.to).trim().toLowerCase() !== "typecheck") continue;
    const parts = descendants(field, "FrontMatterString").flatMap((value) => {
      const text = frontMatterValueText(read(value.from, value.to));
      return text.trim() === "" ? [] : [{ isRest: goesOnPastComment(value), from: value.from + text.length - text.trimStart().length, to: value.from + text.length }];
    });
    const first = parts[0];
    if (!first) return { value: "", from: keyword.to, to: keyword.to };
    const goesOn = parts.findIndex(({ isRest }, at) => at > 0 && !isRest);
    const written = parts.slice(0, goesOn < 0 ? parts.length : goesOn);
    const value = written.map(({ from, to }, at) => (at > 0 && /\s/.test(read(from - 1, from)) ? " " : "") + withoutClosedFrontMatterComments(read(from, to))).join("");
    return { value, from: first.from, to: written.at(-1)!.to };
  }
  return undefined;
}

function writtenMode(define: SyntaxNodeLike, read: Read): TypecheckSetting | undefined {
  const members = defineMemberContent(define);
  for (let property = members?.firstChild ?? null; property; property = property.nextSibling) {
    if (property.name !== "LuauPropertyDefinition") continue;
    const variable = descendant(property, "LuauVariableName");
    const assignment = propertyAssignment(property);
    if (!variable || !assignment || read(variable.from, variable.to) !== "mode") continue;
    const operator = descendant(assignment, "LuauAssignmentOperator");
    return trimmed(read, operator ? operator.to : assignment.from, assignment.to);
  }
  return undefined;
}

function definesTypecheck(node: SyntaxNodeLike, read: Read): boolean {
  if (node.name !== "LuauDefine") return false;
  const name = descendant(node, "LuauDefineName");
  const kind = defineKindNode(node);
  return !!name && !!kind && read(name.from, name.to) === "typecheck" && read(kind.from, kind.to) === "config";
}

export interface SettingScript {
  tree: Tree;
  read: Read;
}

export interface ScriptSetting<Script extends SettingScript> {
  script: Script;
  setting: TypecheckSetting;
}

export function configTypecheckSettings<Script extends SettingScript>(
  scripts: readonly Script[],
): readonly ScriptSetting<Script>[] {
  let settings: ScriptSetting<Script>[] = [];
  const amendments: { script: Script; node: SyntaxNodeLike }[] = [];
  for (const script of scripts) {
    const { tree, read } = script;
    let defined: TypecheckSetting | undefined;
    for (const node of topLevelNodes(tree)) {
      if (!definesTypecheck(node, read)) continue;
      if (amendModeOf(node, read)) amendments.push({ script, node });
      else defined ??= writtenMode(node, read);
    }
    if (defined) settings.push({ script, setting: defined });
  }
  for (const { script, node } of amendments) {
    if (amendRejection(node, script.read)) continue;
    const setting = writtenMode(node, script.read);
    if (setting) settings = [{ script, setting }];
    else if (amendModeOf(node, script.read) === "replace") settings = [];
  }
  return settings;
}
