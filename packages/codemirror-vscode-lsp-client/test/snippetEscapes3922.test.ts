// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { describe, expect, test } from "vitest";
import type * as lsp from "vscode-languageserver-protocol";
import { serverCompletionOption } from "../src/completion";

const accepted = (insertText: string) => {
  const item: lsp.CompletionItem = { label: "item", insertText, insertTextFormat: 2 };
  const option = serverCompletionOption(item, 0, undefined, /^\w*$/);
  const view = new EditorView({ parent: document.body });
  if (typeof option.apply !== "function") throw new Error("the option has no apply function");
  option.apply(view, option, 0, 0);
  const text = view.state.doc.toString();
  const { from, to } = view.state.selection.main;
  view.destroy();
  return `${text.slice(0, from)}|${text.slice(from, to)}${from === to ? "" : "|"}${text.slice(to)}`;
};

describe("accepting a server's snippet undoes the marks the protocol escapes (I-3922)", () => {
  test.each([
    ["a backslash before a quote", String.raw`["a\\"b"] = { $0 }`, String.raw`["a\"b"] = { | }`],
    ["two backslashes", String.raw`["a\\\\"] { $0 }`, String.raw`["a\\"] { | }`],
    ["a dollar sign and a closing brace", String.raw`["a\$b\}"] { $0 }`, `["a$b}"] { | }`],
    ["a dollar sign before a brace", String.raw`["\${x\}"] { $0 }`, "[\"${x}\"] { | }"],
    ["a dollar sign before a digit", String.raw`["\$1"] { $0 }`, `["$1"] { | }`],
    ["a backslash before a brace", String.raw`["\\{\\\}"] { $0 }`, String.raw`["\{\}"] { | }`],
    ["a hash before a brace", "[\"#{x}\"] { $0 }", "[\"#{x}\"] { | }"],
  ])("%s", (_mark, insertText, written) => {
    expect(accepted(insertText)).toBe(written);
  });

  test.each([
    ["a plain block", "name { $0 }", "name { | }"],
    ["nested blocks", "name = { { { $0 } } }", "name = { { { | } } }"],
    ["a field with a default", "show ${1:name} now", "show |name| now"],
    ["a cursor on its own line", "name {\n  $0\n}", "name {\n  |\n}"],
  ])("%s is written as before", (_form, insertText, written) => {
    expect(accepted(insertText)).toBe(written);
  });
});
