import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

function compileAndCapture(source: string, context: RecordingContext): {
  errors: string[];
  recorded: unknown[];
} {
  const { story } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const errors: string[] = [];
  const recorded: unknown[] = [];
  story.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  story.onError = (m: string) => errors.push(m);
  story.ContinueMaximally();
  return { errors, recorded };
}

describe("`local x` bare declaration (no init)", () => {
  test("declares variable initialized to nil", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local x
host_record(x == nil)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([true]);
  });

  test("subsequent re-assignment writes to the local, not a new global", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function inner()
  local y
  y = 42
  host_record(y)
end
inner()
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([42]);
  });

  test("bare local doesn't leak to enclosing scope", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function inner()
  local y
  y = 42
end
inner()
host_record(y == 42)
end
`, context);
    const realErrors = errors.filter((e) => !e.includes("Variable not found"));
    expect(realErrors).toEqual([]);
    expect(recorded).toEqual([false]);
  });
});
