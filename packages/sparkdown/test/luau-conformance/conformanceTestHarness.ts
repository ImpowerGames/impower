import { testCompiler, testStory } from "../engineUnderTest";
import { MAIN_FILE, type DiagnosticRecord, type Layer, type StepRecord } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { compileMessages } from "../runtime/runtimeTestHarness";
import { OK_MARKER_SHOWN, PREAMBLE_LINE_COUNT, wrapConformanceSource } from "./conformanceWrapper";

export {
  EPILOGUE,
  OK_MARKER,
  OK_MARKER_SHOWN,
  PREAMBLE,
  wrapConformanceSource,
} from "./conformanceWrapper";

export interface ConformanceResult {
  errorMessages: string[];
  warningMessages: string[];
  output: string;
  returnedOK: boolean;
}

export interface RecordedConformanceResult extends ConformanceResult {
  printed: string[];
}

const raisedMessage = ({ severity, message, address }: DiagnosticRecord): string => {
  const kind = severity === "error" ? "ERROR" : "WARNING";
  const at = address === null ? null : /^([^:]*?)(?:\.[^.:]*)?:(\d+):\d+$/.exec(address);
  return at ? `RUNTIME ${kind}: '${at[1]}' line ${at[2]}: ${message}` : `RUNTIME ${kind}: ${message}`;
};

const raisedBy = (records: readonly StepRecord[]): DiagnosticRecord[] =>
  records.flatMap((record) => {
    const diagnostics = record.op === "run" ? record.diagnostics : [];
    return [
      ...diagnostics.filter((diagnostic) => diagnostic.severity === "error"),
      ...diagnostics.filter((diagnostic) => diagnostic.severity === "warning"),
    ];
  });

export function runConformanceSource(fixtureSource: string, context: RecordingContext, layer: Layer = "luau"): RecordedConformanceResult {
  return runRecordedSource(wrapConformanceSource(fixtureSource), context, layer);
}

export function runRecordedSource(source: string, context: RecordingContext, layer: Layer): RecordedConformanceResult {
  const { story, program } = recordedStory(new Map([[MAIN_FILE, source]]), layer, context);
  const { errorMessages, warningMessages } = compileMessages(program.program);
  story.onError = () => {};
  const output = story.ContinueMaximally();
  errorMessages.push(...raisedBy(story.records).map(raisedMessage));
  return {
    errorMessages,
    warningMessages,
    output,
    printed: story.records.flatMap(({ logged }) => (logged ?? []).map(({ text }) => text)),
    returnedOK: output.includes(OK_MARKER_SHOWN),
  };
}

export function runConformanceSourceInternally(
  fixtureSource: string,
  fixtureName: string = "main",
): ConformanceResult {
  const uri = "inmemory://luau-conformance/main.sd";
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri,
        type: "script",
        name: "main",
        ext: "sd",
        text: wrapConformanceSource(fixtureSource),
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });

  const program = compiler.compile({ textDocument: { uri } }).program;
  const { errorMessages, warningMessages } = compileMessages(program);

  if (!program.chunks) {
    return {
      errorMessages,
      warningMessages,
      output: "",
      returnedOK: false,
    };
  }

  const story = testStory(program.chunks);

  story.errorMessageFormatter = (_story, raw) => {
    const dm = story.currentDebugMetadata;
    if (!dm) return raw;
    return `${fixtureName}:${Math.max(1, dm.startLineNumber - PREAMBLE_LINE_COUNT)}: ${raw}`;
  };

  story.onError = (msg: string) => {
    errorMessages.push(msg);
  };

  const output = story.ContinueMaximally();

  return {
    errorMessages,
    warningMessages,
    output,
    returnedOK: output.includes(OK_MARKER_SHOWN),
  };
}
