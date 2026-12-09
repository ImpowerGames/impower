import {
  HOST_IS_LITTLE_ENDIAN,
  MAX_COUNT,
  MAX_ID,
  NO_ID,
  QUIET_NAN_HIGH_WORD,
  QUIET_NAN_LOW_WORD,
} from "./byteLayout";
import { PackedProgramError } from "./PackedProgramError";
import { BYTE_STRING, TEXT_ALIGNMENT, TEXT_BYTES_PER_UNIT, encodeText } from "./packedText";

const INITIAL_CAPACITY = 4096;

const within = (value: number, least: number, most: number, what: string): number => {
  if (!Number.isInteger(value) || value < least || value > most) {
    throw new PackedProgramError(
      "unpackable",
      `A packed program writes ${what} from ${least} to ${most}, and the root holds ${value} for one.`,
    );
  }
  return value;
};

export class ByteWriter {
  protected _bytes = new Uint8Array(INITIAL_CAPACITY);
  protected _view = new DataView(this._bytes.buffer);
  protected _length = 0;

  get length(): number {
    return this._length;
  }

  u32(value: number): void {
    this.setU32(this.skip(4), value);
  }

  id(value: number): void {
    this.setId(this.skip(4), value);
  }

  idOrNone(value: number): void {
    const at = this.skip(4);
    this._view.setInt32(at, within(value, NO_ID, MAX_ID, "an id, or -1 for none,"), true);
  }

  i32(value: number): void {
    const at = this.skip(4);
    this._view.setInt32(at, within(value, -MAX_ID - 1, MAX_ID, "a signed 32-bit field"), true);
  }

  f64(value: number): void {
    const at = this.skip(8);
    if (Number.isNaN(value)) {
      this._view.setUint32(at, QUIET_NAN_LOW_WORD, true);
      this._view.setUint32(at + 4, QUIET_NAN_HIGH_WORD, true);
      return;
    }
    this._view.setFloat64(at, value, true);
  }

  bytes(bytes: ArrayLike<number>): void {
    const at = this.skip(bytes.length);
    this._bytes.set(bytes, at);
  }

  setU32(at: number, value: number): void {
    this._view.setUint32(
      at,
      within(value, 0, MAX_COUNT, "an unsigned 32-bit count, size or offset"),
      true,
    );
  }

  setId(at: number, value: number): void {
    this._view.setUint32(at, within(value, 0, MAX_ID, "an id"), true);
  }

  skip(size: number): number {
    const at = this._length;
    this.ensure(size);
    this._length = at + size;
    return at;
  }

  align(size: number): void {
    this.skip((size - (this._length % size)) % size);
  }

  words(words: Int32Array): void {
    const at = this.skip(words.length * 4);
    if (HOST_IS_LITTLE_ENDIAN) {
      this._bytes.set(
        new Uint8Array(words.buffer, words.byteOffset, words.byteLength),
        at,
      );
      return;
    }
    for (let i = 0; i < words.length; i += 1) {
      this._view.setInt32(at + i * 4, words[i]!, true);
    }
  }

  text(text: string): void {
    const size = this.skip(4);
    const at = this._length;
    this.ensure(text.length * TEXT_BYTES_PER_UNIT);
    const written = encodeText(text, this._bytes.subarray(at));
    this._length = at + written;
    this._view.setUint32(size, within(written, 0, MAX_ID, "a text's length"), true);
    this.align(TEXT_ALIGNMENT);
  }

  byteString(bytes: Uint8Array): void {
    this.u32((within(bytes.length, 0, MAX_ID, "a byte string's length") | BYTE_STRING) >>> 0);
    this.bytes(bytes);
    this.align(TEXT_ALIGNMENT);
  }

  finish(): Uint8Array {
    return this._bytes.slice(0, this._length);
  }

  protected ensure(size: number): void {
    const needed = this._length + size;
    if (needed <= this._bytes.length) {
      return;
    }
    const grown = new Uint8Array(Math.max(needed, this._bytes.length * 2));
    grown.set(this._bytes.subarray(0, this._length));
    this._bytes = grown;
    this._view = new DataView(grown.buffer);
  }
}
