const PAINT =
  /^(?:background(?!.*(?:attachment|blend|clip|origin|position|repeat|size))|border(?!.*(?:radius|spacing|collapse))|outline(?!.*offset)|box[-_]?shadow$|backdrop[-_]?filter$|content$|image$)/i;

const NO_PAINT = /^(?:|0(?:px)?|none|transparent|normal)$/i;

export const paintsBox = (style: unknown): boolean =>
  style !== null &&
  typeof style === "object" &&
  Object.entries(style).some(([key, value]) =>
    value !== null && typeof value === "object" ? paintsBox(value) || PAINT.test(key) : value != null && PAINT.test(key) && !NO_PAINT.test(String(value).trim()),
  );
