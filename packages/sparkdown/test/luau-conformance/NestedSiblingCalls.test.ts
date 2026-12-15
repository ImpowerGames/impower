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

describe("nested-function siblings capture each other as upvalues", () => {
  test("function checkmessage() calls function doit() declared earlier in the same scope", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function doit(s)
  return s + 1
end
function checkmessage(prog)
  return doit(prog)
end
host_record(checkmessage(41))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([42]);
  });

  test("external declarations are NOT wrongly captured as upvals", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function inner()
  host_record(99)
end
inner()
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([99]);
  });

  test("stdlib calls inside nested function bodies stay routed to stdlib", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
function inner(s)
  return tostring(s)
end
host_record(inner(42))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["42"]);
  });
});
