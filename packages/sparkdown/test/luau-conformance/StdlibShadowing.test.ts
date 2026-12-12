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

describe("local declarations can shadow built-in stdlib names", () => {
  test("local unpack = table.unpack does not error at compile time", (context) => {
    const { errors } = compileAndCapture(`scene start
  & run()
  done
end

function run()
local unpack = table.unpack
host_record(1)
end
external host_record(v)
`, context);
    const fatal = errors.filter(
      (e) =>
        !e.includes("Variable not found") &&
        !e.includes("cannot be used for the name of a temp"),
    );
    expect(fatal).toEqual([]);
  });

  test("local count can be reassigned from inside a closure body", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local count = 0
local function inc() count = count + 1 end
inc()
inc()
inc()
host_record(count)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });

  test("function parameter can shadow a stdlib name", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function f(print)
  host_record(print)
end
f(42)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([42]);
  });

});
