// value-level: the already-read text of a keyframe key, naming its position
const KEYFRAME_POSITION = /^(?:from|to|[-+]?(?:\d*[.])?\d+%)$/;

// value-level: the already-read text of a keyframe key, naming its position
export const isKeyframePosition = (key: string): boolean => KEYFRAME_POSITION.test(key);

const KEYFRAMED_KINDS: ReadonlySet<string> = new Set(["animation", "morph", "texteffect"]);

export const holdsKeyframes = (type: string, path: readonly string[]): boolean =>
  path.length === 1 && path[0] === "keyframes" && KEYFRAMED_KINDS.has(type);
