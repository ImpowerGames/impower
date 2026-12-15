import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";

function compileAndCapture(source: string, context: RecordingContext): { errors: string[]; recorded: unknown[] } {
  const { story } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const errors: string[] = [];
  const recorded: unknown[] = [];
  story.BindExternalFunction("host_record", (v: unknown) => { recorded.push(v); return v; });
  story.onError = (m: string) => errors.push(m);
  story.ContinueMaximally();
  return { errors, recorded };
}

describe("stdlib constants", () => {
  test("math.pi evaluates to Math.PI", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(math.pi)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([Math.PI]);
  });

  test("math.huge evaluates to true Infinity", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(math.huge)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([Infinity]);
  });

  test("_VERSION evaluates to 'Luau'", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(_VERSION)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Luau"]);
  });
});
