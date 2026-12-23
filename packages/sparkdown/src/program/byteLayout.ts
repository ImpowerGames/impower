export const HOST_IS_LITTLE_ENDIAN =
  new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export const MAX_ID = 0x7fffffff;

export const MAX_COUNT = 0xffffffff;

export const NO_ID = -1;

export const QUIET_NAN_LOW_WORD = 0;

export const QUIET_NAN_HIGH_WORD = 0x7ff80000;
