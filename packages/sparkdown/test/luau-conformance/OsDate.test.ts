import { beforeAll, describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource } from "./conformanceTestHarness";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

const FIXED_EPOCH = 1779287445;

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

describe("os.date — format strings", () => {
  test("%Y-%m-%d format", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(os.date("!%Y-%m-%d", ${FIXED_EPOCH}))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["2026-05-20"]);
  });

  test("time-only %H:%M:%S", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(os.date("!%H:%M:%S", ${FIXED_EPOCH}))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["14:30:45"]);
  });

  test("12-hour clock with %I and %p", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(os.date("!%I:%M %p", ${FIXED_EPOCH}))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["02:30 PM"]);
  });

  test("named weekday + month: %A %B", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(os.date("!%A, %B %d, %Y", ${FIXED_EPOCH}))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Wednesday, May 20, 2026"]);
  });

  test("abbreviated %a %b", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(os.date("!%a %b %d", ${FIXED_EPOCH}))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Wed May 20"]);
  });

  test("%%  produces literal percent", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(os.date("!%d%% done", ${FIXED_EPOCH}))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["20% done"]);
  });

  test("day-of-year %j", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
host_record(os.date("!%j", ${FIXED_EPOCH}))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["140"]);
  });
});

describe("os.date — table form (*t)", () => {
  test("returns a table with all fields", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)
scene start
  & run()
  done
end

function run()
local t = os.date("!*t", ${FIXED_EPOCH})
host_record(t.year)
host_record(t.month)
host_record(t.day)
host_record(t.hour)
host_record(t.min)
host_record(t.sec)
host_record(t.wday)
host_record(t.yday)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([2026, 5, 20, 14, 30, 45, 4, 140]);
  });
});

describe("os.date — error paths", () => {
  test("unknown conversion errors", (context) => {
    const snippet = `local text = os.date("!%Q", ${FIXED_EPOCH})`;
    expect(vm(snippet)).toMatchObject({
      status: "runtime-error",
      error: "main:1: invalid argument #1 to 'date' (invalid conversion specifier)",
    });
    const result = runConformanceSource(snippet, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages).toHaveLength(1);
  });

  test("a % at the end of the format is kept", (context) => {
    const snippet = `local ok, text = pcall(os.date, "!%Y-%", ${FIXED_EPOCH})
print(text)`;
    expect(vm(snippet)).toMatchObject({ status: "ok", error: null, prints: ["2026-%"] });
    const result = runConformanceSource(snippet, context);
    expect(result.errorMessages).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });
});
