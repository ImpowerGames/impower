const OK_MARKER_TEXT = "LUAU_CONFORMANCE_OK";

export const OK_MARKER = `__${OK_MARKER_TEXT}__`;

export const OK_MARKER_WRITTEN = `<u=2>${OK_MARKER_TEXT}</u>`;

export const PREAMBLE = `scene start
  & run()
  : ${OK_MARKER}
  done
end

function run()
`;

export const EPILOGUE = `
end
`;

export const PREAMBLE_LINE_COUNT = (PREAMBLE.match(/\n/g)?.length ?? 0) + 1;

export function wrapConformanceSource(fixtureSource: string): string {
  return `${PREAMBLE}\n${fixtureSource}\n${EPILOGUE}`;
}
