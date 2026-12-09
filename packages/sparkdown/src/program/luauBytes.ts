const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

const continuation = (byte: number | undefined): boolean =>
  byte !== undefined && (byte & 0xc0) === 0x80;

const sequenceAt = (bytes: Uint8Array, at: number): number => {
  const lead = bytes[at]!;
  if (lead < 0x80) {
    return 1;
  }
  const second = bytes[at + 1];
  if (lead >= 0xc2 && lead <= 0xdf) {
    return continuation(second) ? 2 : 0;
  }
  if (lead >= 0xe0 && lead <= 0xef) {
    const low = lead === 0xe0 ? 0xa0 : 0x80;
    const high = lead === 0xed ? 0x9f : 0xbf;
    return second !== undefined &&
      second >= low &&
      second <= high &&
      continuation(bytes[at + 2])
      ? 3
      : 0;
  }
  if (lead >= 0xf0 && lead <= 0xf4) {
    const low = lead === 0xf0 ? 0x90 : 0x80;
    const high = lead === 0xf4 ? 0x8f : 0xbf;
    return second !== undefined &&
      second >= low &&
      second <= high &&
      continuation(bytes[at + 2]) &&
      continuation(bytes[at + 3])
      ? 4
      : 0;
  }
  return 0;
};

export const isUtf8 = (bytes: Uint8Array): boolean => {
  for (let at = 0; at < bytes.length; ) {
    const size = sequenceAt(bytes, at);
    if (size === 0) {
      return false;
    }
    at += size;
  }
  return true;
};

export const luauBytesText = (bytes: Uint8Array): string => {
  if (isUtf8(bytes)) {
    return strict.decode(bytes);
  }
  let text = "";
  for (let at = 0; at < bytes.length; ) {
    const size = sequenceAt(bytes, at);
    if (size === 0) {
      text += String.fromCharCode(bytes[at]!);
      at += 1;
    } else {
      text += strict.decode(bytes.subarray(at, at + size));
      at += size;
    }
  }
  return text;
};

export const byteStringKey = (bytes: Uint8Array): string => {
  let key = "";
  for (const byte of bytes) {
    key += String.fromCharCode(byte);
  }
  return key;
};

export const textBytes = (text: string): Uint8Array => encoder.encode(text);

export const joinBytes = (parts: readonly Uint8Array[]): Uint8Array => {
  let size = 0;
  for (const part of parts) {
    size += part.length;
  }
  const joined = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
};

export class LuauByteWriter {
  protected _bytes = new Uint8Array(16);
  protected _length = 0;

  byte(value: number): void {
    this.ensure(1);
    this._bytes[this._length++] = value;
  }

  codePoint(point: number): void {
    if (point < 0x80) {
      this.byte(point);
    } else if (point < 0x800) {
      this.byte(0xc0 | (point >> 6));
      this.byte(0x80 | (point & 0x3f));
    } else if (point < 0x10000) {
      this.byte(0xe0 | (point >> 12));
      this.byte(0x80 | ((point >> 6) & 0x3f));
      this.byte(0x80 | (point & 0x3f));
    } else {
      this.byte(0xf0 | (point >> 18));
      this.byte(0x80 | ((point >> 12) & 0x3f));
      this.byte(0x80 | ((point >> 6) & 0x3f));
      this.byte(0x80 | (point & 0x3f));
    }
  }

  text(text: string): void {
    for (let i = 0; i < text.length; i += 1) {
      const point = text.codePointAt(i)!;
      if (point > 0xffff) {
        i += 1;
      }
      this.codePoint(point);
    }
  }

  finish(): Uint8Array {
    return this._bytes.slice(0, this._length);
  }

  protected ensure(size: number): void {
    if (this._length + size <= this._bytes.length) {
      return;
    }
    const grown = new Uint8Array(Math.max(this._length + size, this._bytes.length * 2));
    grown.set(this._bytes.subarray(0, this._length));
    this._bytes = grown;
  }
}
