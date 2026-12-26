import { describe, expect, it } from "vitest";
import { compileScript, programSession } from "../program/programHarness";
import {
  AFTER_EMPTY_BLOCK,
  AFTER_LABEL,
  AFTER_OPENING_BLOCK,
  CUES_AFTER_OTHER_TEXT,
  INSIDE_OPENING_BLOCK,
  LEVELS,
} from "../runtime/midLineBlockScripts";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { divergedFields, fieldSig } from "./programSignature";

const URI = "inmemory:///block.sd";

const [LEVEL] = LEVELS;

const SCRIPTS = [
  ...AFTER_OPENING_BLOCK,
  ...INSIDE_OPENING_BLOCK,
  ...CUES_AFTER_OTHER_TEXT,
  ...AFTER_EMPTY_BLOCK,
  ...AFTER_LABEL,
].map(({ name, formatted }): [string, string] => [name, formatted(LEVEL!)]);

const editing = (text: string) => {
  const editor = new Editor(openRegistry(URI, text), URI, text);
  const session = programSession(text);
  return (from: number, to: number, insert: string, label: string) => {
    editor.replace(from, to, insert);
    session.replace(from, to, insert);
    expect(session.text).toBe(editor.text);
    expectParity(editor.registry, URI, editor.text, `${label}\n${editor.text}`);
    const fresh = compileScript(editor.text).program;
    expect(divergedFields(fieldSig(fresh), fieldSig(session.program)), `${label}\n${editor.text}`).toEqual([]);
  };
};

const blockLines = (text: string) => {
  const lines = text.split("\n");
  const from = lines.indexOf("scene start") + 1;
  return { lines, from, to: lines.indexOf("end", from) };
};

describe("a block that opens after other text on its line reads the same after an edit as in a new compile", () => {
  it.each(SCRIPTS)("typing %s line by line", (_, text) => {
    const { lines, from, to } = blockLines(text);
    const edit = editing([...lines.slice(0, from), ...lines.slice(to)].join("\n"));
    let at = lines.slice(0, from).join("\n").length + 1;
    for (const line of lines.slice(from, to)) {
      edit(at, at, `${line}\n`, `typed ${line}`);
      at += line.length + 1;
    }
  });

  it.each(SCRIPTS)("changing the indentation of each line of %s", (_, text) => {
    const { lines, from, to } = blockLines(text);
    const edit = editing(text);
    let at = lines.slice(0, from).join("\n").length + 1;
    for (const line of lines.slice(from, to)) {
      const written = /^[ ]*/.exec(line)![0];
      let current = written;
      for (const next of ["", written.slice(2), `${written}  `, written]) {
        if (next === current) continue;
        edit(at, at + current.length, next, `indented ${line} by ${next.length}`);
        current = next;
      }
      at += line.length + 1;
    }
  });
});
