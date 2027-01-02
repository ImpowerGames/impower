import { expect, it } from "vitest";
import { compileScript, describeRoot, MAIN_URI, programSession } from "./programHarness";

const SCRIPT = `scene start
  choose
    for i = 1, 2 do
      + Take {cycle | local a = i if a == 1 then a = 7 end a | 0 end}.
        Took it.
    end
    if true then
      + Wait {cycle | local b = 1 do b = 2 end b | 0 end}.
        Waited.
    end
    + Leave
  end
end
`;

const EDITS: [string, string][] = [
  ["a = 7", "a = 9"],
  ["Took it.", "Took it at once."],
  ["do b = 2 end b", "b"],
  ["local b = 1 b", "local b = 1 while b < 4 do b = b + 1 end b"],
  [
    "    if true then\n",
    "    if true then\n      + Look {cycle | local c = 1 repeat c = c + 1 until c > 2 c | 0 end}.\n        Looked.\n",
  ],
  ["    for i = 1, 2 do\n", "    for i = 1, 3 do\n"],
];

it("an edit to an option inside a block that holds a block in its text compiles as a new compile does (I-5081)", () => {
  const session = programSession(SCRIPT);
  for (const [before, after] of EDITS) {
    session.edit(before, after);
    const fresh = compileScript(session.text).program;
    expect(session.program.diagnostics?.[MAIN_URI] ?? [], after).toEqual([]);
    expect(fresh.diagnostics?.[MAIN_URI] ?? [], after).toEqual([]);
    expect(describeRoot(session.program.chunks!), after).toEqual(describeRoot(fresh.chunks!));
  }
});
