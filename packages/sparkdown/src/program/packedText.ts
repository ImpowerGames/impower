const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const HIGH_SURROGATE = 0xd800;
const LOW_SURROGATE = 0xdc00;
const SURROGATE_END = 0xe000;
const MAX_CODE_POINT = 0x10ffff;

export const TEXT_BYTES_PER_UNIT = 3;

export const TEXT_ALIGNMENT = 4;

export const BYTE_STRING = 0x80000000;

export const encodeText = (text: string, into: Uint8Array): number =>
  text.isWellFormed()
    ? encoder.encodeInto(text, into).written
    : encodeCodePoints(text, into);

export const decodeText = (bytes: Uint8Array): string | undefined => {
  try {
    return decoder.decode(bytes);
  } catch {
    return decodeCodePoints(bytes);
  }
};

const encodeCodePoints = (text: string, into: Uint8Array): number => {
  let at = 0;
  for (let i = 0; i < text.length; i += 1) {
    const point = text.codePointAt(i)!;
    if (point > 0xffff) {
      i += 1;
    }
    if (point < 0x80) {
      into[at++] = point;
    } else if (point < 0x800) {
      into[at++] = 0xc0 | (point >> 6);
      into[at++] = 0x80 | (point & 0x3f);
    } else if (point < 0x10000) {
      into[at++] = 0xe0 | (point >> 12);
      into[at++] = 0x80 | ((point >> 6) & 0x3f);
      into[at++] = 0x80 | (point & 0x3f);
    } else {
      into[at++] = 0xf0 | (point >> 18);
      into[at++] = 0x80 | ((point >> 12) & 0x3f);
      into[at++] = 0x80 | ((point >> 6) & 0x3f);
      into[at++] = 0x80 | (point & 0x3f);
    }
  }
  return at;
};

const SEQUENCES = [
  { from: 0x00, to: 0x7f, size: 1, bits: 0x7f, least: 0 },
  { from: 0xc2, to: 0xdf, size: 2, bits: 0x1f, least: 0x80 },
  { from: 0xe0, to: 0xef, size: 3, bits: 0x0f, least: 0x800 },
  { from: 0xf0, to: 0xf4, size: 4, bits: 0x07, least: 0x10000 },
];

const decodeCodePoints = (bytes: Uint8Array): string | undefined => {
  let text = "";
  let afterHigh = false;
  for (let i = 0; i < bytes.length; ) {
    const lead = bytes[i]!;
    const sequence = SEQUENCES.find((s) => lead >= s.from && lead <= s.to);
    if (!sequence || i + sequence.size > bytes.length) {
      return undefined;
    }
    let point = lead & sequence.bits;
    for (let k = 1; k < sequence.size; k += 1) {
      const continuation = bytes[i + k]!;
      if ((continuation & 0xc0) !== 0x80) {
        return undefined;
      }
      point = (point << 6) | (continuation & 0x3f);
    }
    const low = point >= LOW_SURROGATE && point < SURROGATE_END;
    if (point < sequence.least || point > MAX_CODE_POINT || (low && afterHigh)) {
      return undefined;
    }
    afterHigh = point >= HIGH_SURROGATE && point < LOW_SURROGATE;
    text += String.fromCodePoint(point);
    i += sequence.size;
  }
  return text;
};
