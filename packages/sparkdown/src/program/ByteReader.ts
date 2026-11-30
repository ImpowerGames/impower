import { HOST_IS_LITTLE_ENDIAN } from "./byteOrder";
import { PackedProgramError } from "./PackedProgramError";
import { TEXT_ALIGNMENT, decodeText } from "./packedText";

export class ByteReader {
  protected _view: DataView;
  protected _at: number;
  protected _end: number;

  constructor(
    protected _bytes: Uint8Array,
    readonly what: string,
    start = 0,
    end = _bytes.length,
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

  f64(): number {
    return this._view.getFloat64(this.take(8), true);
  }

  bytes(size: number): Uint8Array {
    const at = this.take(size);
    return this._bytes.subarray(at, at + size);
  }

  count(itemSize: number): number {
    const count = this.u32();
    if (count * itemSize > this.remaining) {
      throw new PackedProgramError(
        "truncated",
        `${this.what} counts ${count} entries of at least ${itemSize} bytes at byte ${this._at - 4}, and ${this.remaining} bytes are left.`,
      );
    }
    return count;
  }

  words(count: number): Int32Array {
    const at = this.take(count * 4);
    if (HOST_IS_LITTLE_ENDIAN) {
      return new Int32Array(this._bytes.slice(at, at + count * 4).buffer);
    }
    const words = new Int32Array(count);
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
    return new ByteReader(this._bytes, what, at, at + size);
  }

  finish(): void {
    if (this.remaining > 0) {
      throw new PackedProgramError(
        "malformed",
        `${this.what} holds ${this.remaining} bytes after its last field, at byte ${this._at}.`,
      );
    }
  }

  protected take(size: number): number {
    const at = this._at;
    if (size > this.remaining) {
      throw new PackedProgramError(
        "truncated",
        `${this.what} needs ${size} bytes at byte ${at}, and ${this.remaining} are left.`,
      );
    }
    this._at = at + size;
    return at;
  }
}
