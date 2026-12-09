const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

const continuation = (byte: number | undefined): boolean =>
  byte !== undefined && (byte & 0xc0) === 0x80;

const within = (byte: number | undefined, low: number, high: number): boolean =>
  byte !== undefined && byte >= low && byte <= high;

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
    return within(second, low, high) && continuation(bytes[at + 2]) ? 3 : 0;
  }
  if (lead >= 0xf0 && lead <= 0xf4) {
    const low = lead === 0xf0 ? 0x90 : 0x80;
    const high = lead === 0xf4 ? 0x8f : 0xbf;
    return within(second, low, high) &&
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

export const isAscii = (bytes: Uint8Array): boolean => bytes.every((byte) => byte < 0x80);

export interface LuauBytes {
  readonly bytes: Uint8Array;
  readonly raw: boolean;
}

export const luauStringText = ({ bytes, raw }: LuauBytes): string =>
  raw ? byteStringText(bytes) : strict.decode(bytes);

export const byteStringText = (bytes: Uint8Array): string => {
  let text = "";
  for (const byte of bytes) {
    text += String.fromCharCode(byte);
  }
  return text;
};

export const latin1Bytes = (text: string): Uint8Array | null => {
  const bytes = new Uint8Array(text.length);
  let high = false;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit > 0xff) {
      return null;
    }
    high ||= unit >= 0x80;
    bytes[i] = unit;
  }
  return high ? bytes : null;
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
  protected _raw = false;

  escape(value: number): void {
    if (value >= 0x80) {
      this._raw = true;
    }
    this.byte(value);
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

  finish(): LuauBytes {
    const bytes = this._bytes.slice(0, this._length);
    return { bytes, raw: this._raw || !isUtf8(bytes) };
  }

  protected byte(value: number): void {
    this.ensure(1);
    this._bytes[this._length++] = value;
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
