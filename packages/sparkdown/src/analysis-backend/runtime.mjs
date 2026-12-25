let native;
const now = () => performance.now();
const encoder = new TextEncoder();
let inputEncodingMs = 0;
function allocate(bytes, terminator, buffers) {
  const pointer = native.ccall("analysis_allocate", "number", ["number"], [bytes.length + terminator.length]);
  if (!pointer) throw new RangeError("WASM input memory allocation failed");
  buffers.push(pointer);
  native.writeArrayToMemory(bytes, pointer);
  native.writeArrayToMemory(terminator, pointer + bytes.length);
  return pointer;
}
function call(name, types, args) {
  const buffers = [];
  try {
    const start = now();
    const values = args.map((value, i) => {
      if (types[i] === "bytes") return allocate(value, [], buffers);
      return types[i] === "string" ? allocate(encoder.encode(value), [0], buffers) : value;
    });
    inputEncodingMs += now() - start;
    return JSON.parse(native.ccall(name, "string", types.map(() => "number"), values));
  } finally {
    for (const pointer of buffers.reverse()) native.ccall("analysis_free", null, ["number"], [pointer]);
  }
}
function updateUnits({ units = [], unitContexts = [], removeUnits = [], programNames, definitionShapes = [] }) {
  const steps = [
    ...removeUnits.map(name => ["analysis_unit_remove", ["string"], [name]]),
    ...units.map(unit => ["analysis_unit_source", ["string", "string", "bytes", "number"], [unit.name, unit.source, unit.ast, unit.ast.length]]),
    ...unitContexts.map(unit => ["analysis_unit_context", ["string", "number", "string", "number"], [unit.name, unit.mode, unit.prelude, unit.onlyDefinitions ? 1 : 0]]),
    ...(programNames === undefined ? [] : [["analysis_program_names", ["string", "string"], programNames]]),
    ...definitionShapes.map(shape => ["analysis_definition_shape", ["string", "string"], shape]),
  ];
  for (const step of steps) {
    const result = call(...step);
    if (result.status !== "ok") return result;
  }
  return { status: "ok", decodedUnits: units.length };
}
function messageBytes(message) {
  const units = message.payload?.units ?? [];
  const text = units.length ? { ...message, payload: { ...message.payload, units: units.map(({ ast, ...unit }) => unit) } } : message;
  return units.reduce((total, unit) => total + unit.ast.length, encoder.encode(JSON.stringify(text)).length);
}
export async function handleAnalysisRequest(message, initialize) {
  const start = now();
  inputEncodingMs = 0;
  let initializationMs = 0, checkingMs = 0;
  let nativeEncodingMs = 0;
  let result;
  try {
    const { operation, payload } = message;
    if (operation === "initialize") {
      const t = now();
      native = await initialize();
      result = call("analysis_create", ["number", "number"], [payload.mode, payload.heap]);
      initializationMs = now() - t;
    } else if (!native) result = { status: "error", message: "Backend was not initialized" };
    else if (operation === "update") {
      result = { status: "ok" };
      for (const d of payload.documents ?? []) {
        result = call("analysis_set", ["string", "string", "number"], [d.module, d.source, 0]);
        if (result.status !== "ok") break;
      }
      if (result.status === "ok") for (const name of payload.removeDocuments ?? []) {
        result = call("analysis_set", ["string", "string", "number"], [name, "", 1]);
        if (result.status !== "ok") break;
      }
      if (result.status === "ok") for (const d of payload.definitions ?? []) {
        result = call("analysis_definition", ["string", "string", "number"], [d.name, d.source, 0]);
        if (result.status !== "ok") break;
      }
      if (result.status === "ok") for (const name of payload.removeDefinitions ?? []) {
        result = call("analysis_definition", ["string", "string", "number"], [name, "", 1]);
        if (result.status !== "ok") break;
      }
      if (result.status === "ok" && ((payload.definitions?.length ?? 0) + (payload.removeDefinitions?.length ?? 0) > 0))
        result = call("analysis_commit_definitions", [], []);
      if (result.status === "ok") result = updateUnits(payload);
    } else if (operation === "check") {
      const t = now();
      result = call("analysis_check", ["string", "number"], [payload.module, payload.seconds]);
      checkingMs = result.nativeCheckingMs ?? now() - t;
      nativeEncodingMs = result.nativeEncodingMs ?? 0;
    } else if (operation === "check-units") {
      result = call("analysis_check_units", ["number"], [payload.seconds]);
      checkingMs = result.nativeCheckingMs ?? 0;
      nativeEncodingMs = result.nativeEncodingMs ?? 0;
    } else if (operation === "query-unit") {
      result = call("analysis_query_unit", ["string", "number", "number", "number"], [payload.name, payload.line, payload.column, payload.maxLength]);
    } else if (operation === "query") {
      result = call("analysis_query", ["string", "number", "number", "number"], [payload.module, payload.line, payload.column, payload.maxLength]);
    } else if (operation === "complete-unit") {
      const { name, line, column, before, after = { line: -1, column: -1 }, maxLength } = payload;
      result = call("analysis_query_unit_completions", ["string", ...Array(7).fill("number")], [name, line, column, before.line, before.column, after.line, after.column, maxLength]);
    } else if (operation === "complete") {
      result = call("analysis_query_completions", ["string", "number", "number", "number"], [payload.module, payload.line, payload.column, payload.maxLength]);
    } else if (operation === "dispose") {
      native.ccall("analysis_dispose", null, [], []);
      native = undefined;
      result = { status: "ok" };
    } else throw Error("Unknown analysis operation");
  } catch (error) {
    const message = String(error);
    const memoryFailure = /Aborted\(OOM\)/i.test(message) || (error instanceof RangeError && /WebAssembly.Memory|memory allocation|Array buffer allocation/i.test(message));
    result = { status: memoryFailure ? "memory-limit" : "error", message };
    native = undefined;
  }
  const encodingStart = now();
  const body = JSON.stringify(result);
  const inputBytes = messageBytes(message);
  const outputBytes = encoder.encode(body).length;
  return { id: message.id, body, initializationMs, checkingMs, encodingMs: inputEncodingMs + nativeEncodingMs + now() - encodingStart, workerMs: now() - start,
    inputBytes, outputBytes,
    linearMemoryBytes: native ? native.ccall("analysis_memory_bytes", "number", [], []) : 0 };
}
