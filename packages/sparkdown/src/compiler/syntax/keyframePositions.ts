// value-level: the already-read text of a keyframe key, naming its position
const KEYFRAME_POSITION = /^(?:from|to|[-+]?(?:\d*[.])?\d+%)$/;

// value-level: the already-read text of a keyframe key, naming its position
export const isKeyframePosition = (key: string): boolean => KEYFRAME_POSITION.test(key);
