
import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

function compileAndRun(source: string, context: RecordingContext) {
  const { story, program } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const errs: string[] = [];
  for (const docDiagnostics of Object.values(program.program.diagnostics ?? {})) {
    for (const d of docDiagnostics) {
      const raw = (d as any).message;
      const m = typeof raw === "string" ? raw : raw?.value ?? JSON.stringify(d);
      const sev = (d as any).severity;
      if (sev === 1) errs.push(m);
    }
  }
  return { story, errs };
}

describe("bare statement-level calls inside function bodies", () => {
  test("bare call fires the bound external", (context) => {
    const src = `external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(42)
end
`;
    const { story, errs } = compileAndRun(src, context);
    expect(errs).toEqual([]);
    const recorded: unknown[] = [];
    story.BindExternalFunction("host_record", (v: unknown) => {
      recorded.push(v);
      return v;
    });
    story.ContinueMaximally();
    expect(recorded).toEqual([42]);
  });

  test("prefixed call still works (regression guard)", (context) => {
    const src = `external host_record(v)

scene start
  & run()
  done
end

function run()
host_record(99)
end
`;
    const { story, errs } = compileAndRun(src, context);
    expect(errs).toEqual([]);
    const recorded: unknown[] = [];
    story.BindExternalFunction("host_record", (v: unknown) => {
      recorded.push(v);
      return v;
    });
    story.ContinueMaximally();
    expect(recorded).toEqual([99]);
  });

  test("bare DOTTED stdlib call fires (table.insert without `&`)", (context) => {
    const src = `external host_record(v)

scene start
  & run()
  done
end

function run()
local t = { 1, 2, 3 }
table.insert(t, 99)
host_record(table.concat(t, ","))
end
`;
    const { story, errs } = compileAndRun(src, context);
    expect(errs).toEqual([]);
    const recorded: unknown[] = [];
    story.BindExternalFunction("host_record", (v: unknown) => {
      recorded.push(v);
      return v;
    });
    story.ContinueMaximally();
    expect(recorded).toEqual(["1,2,3,99"]);
  });
});
