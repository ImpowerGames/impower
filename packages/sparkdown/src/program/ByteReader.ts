import {
  HOST_IS_LITTLE_ENDIAN,
  MAX_ID,
  NO_ID,
  QUIET_NAN_HIGH_WORD,
  QUIET_NAN_LOW_WORD,
} from "./byteLayout";
import { PackedProgramError, type PackedProgramProblem } from "./PackedProgramError";
import { BYTE_STRING, TEXT_ALIGNMENT, decodeText } from "./packedText";
import { isAscii } from "./luauBytes";
import type { PackedString } from "./packedProgram";

export class ByteReader {
  protected _view: DataView;
  protected _at: number;
  protected _end: number;

  constructor(
    protected _bytes: Uint8Array,
    readonly what: string,
    start = 0,
    end = _bytes.length,
    protected _within: ByteReader | null = null,
  ) {
    this._view = new DataView(_bytes.buffer, _bytes.byteOffset, _bytes.byteLength);
    this._at = start;
    this._end = end;
  }

  get offset(): number {
    return this._at;
  }

  get remaining(): number {
    return this._end - this._at;
  }

  u32(): number {
    return this._view.getUint32(this.take(4), true);
  }

  i32(): number {
    return this._view.getInt32(this.take(4), true);
  }

  id(): number {
    const at = this.take(4);
    const id = this._view.getUint32(at, true);
    if (id > MAX_ID) {
      throw new PackedProgramError(
        "out-of-range",
        `${this.what} holds the id ${id} at byte ${at}, and an id is at most ${MAX_ID}.`,
      );
    }
    return id;
  }

  idOrNone(): number {
    const at = this.take(4);
    const id = this._view.getInt32(at, true);
    if (id < NO_ID) {
      throw new PackedProgramError(
        "out-of-range",
        `${this.what} holds the id ${id >>> 0} at byte ${at}, and an id is at most ${MAX_ID}, or -1 for none.`,
      );
    }
    return id;
  }

  f64(): number {
    const at = this.take(8);
    const value = this._view.getFloat64(at, true);
    if (
      Number.isNaN(value) &&
      (this._view.getUint32(at, true) !== QUIET_NAN_LOW_WORD ||
        this._view.getUint32(at + 4, true) !== QUIET_NAN_HIGH_WORD)
    ) {
      throw new PackedProgramError(
        "malformed",
        `${this.what} holds a NaN at byte ${at} that is not written as the quiet NaN, 7ff8000000000000.`,
      );
    }
    return value;
  }

  bytes(size: number): Uint8Array {
    const at = this.take(size);
    return this._bytes.subarray(at, at + size);
  }

  count(itemSize: number): number {
    const count = this.u32();
    if (count * itemSize > this.remaining) {
      throw new PackedProgramError(
        this.shortfall,
        `${this.what} counts ${count} entries of at least ${itemSize} bytes at byte ${this._at - 4}, and ${this.remaining} bytes are left.`,
      );
    }
    return count;
  }

  words(count: number): Int32Array {
    const at = this.take(count * 4);
    const words = new Int32Array(count);
    if (HOST_IS_LITTLE_ENDIAN) {
      new Uint8Array(words.buffer).set(this._bytes.subarray(at, at + count * 4));
      return words;
    }
    for (let i = 0; i < count; i += 1) {
      words[i] = this._view.getInt32(at + i * 4, true);
    }
    return words;
  }

  text(): string {
    const size = this.u32();
    const at = this.take(size);
    const text = decodeText(this._bytes.subarray(at, at + size));
    if (text === undefined) {
      throw new PackedProgramError(
        "malformed",
        `${this.what} holds a string at byte ${at} that is not UTF-8.`,
      );
    }
    this.align(TEXT_ALIGNMENT);
    return text;
  }

  packedString(): PackedString {
    const at = this._at;
    const word = this.u32();
    if ((word & BYTE_STRING) === 0) {
      this._at = at;
      return this.text();
    }
    const start = this._at;
    const bytes = this.bytes((word & ~BYTE_STRING) >>> 0).slice();
    if (isAscii(bytes)) {
      throw new PackedProgramError(
        "malformed",
        `${this.what} holds a byte string at byte ${start} with no byte above 0x7F, and such a string is written as a text.`,
      );
    }
    this.align(TEXT_ALIGNMENT);
    return bytes;
  }

  align(size: number): void {
    const padding = (size - (this._at % size)) % size;
    const at = this.take(padding);
    for (let i = at; i < at + padding; i += 1) {
      if (this._bytes[i] !== 0) {
        throw new PackedProgramError(
          "malformed",
          `${this.what} holds a byte that is not zero in the padding at byte ${i}.`,
        );
      }
    }
  }

  part(what: string, size: number): ByteReader {
    const at = this.take(size);
    return new ByteReader(this._bytes, what, at, at + size, this);
  }

  finish(): void {
    if (this.remaining > 0) {
      throw new PackedProgramError(
        "malformed",
        `${this.what} holds ${this.remaining} bytes after its last field, at byte ${this._at}.`,
      );
    }
  }

  protected get shortfall(): PackedProgramProblem {
    return this._within ? "malformed" : "truncated";
  }

  protected take(size: number): number {
    const at = this._at;
    if (size > this.remaining) {
      throw new PackedProgramError(
        this.shortfall,
        `${this.what} needs ${size} bytes at byte ${at}, and ${this.remaining} are left.`,
      );
    }
    this._at = at + size;
    return at;
  }
}
