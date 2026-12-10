export type PresenceStyleMotion = "show" | "hide";

interface PresenceStyleBlocks extends Record<PresenceStyleMotion, boolean> {
  showing: Record<string, Record<PresenceStyleMotion, boolean>>;
}

const PRESENCE_BLOCKS: Record<PresenceStyleMotion, RegExp> = {
  show: /@(?:initial|show)(?![\p{L}\p{N}_-])/u,
  hide: /@hide(?![\p{L}\p{N}_-])/u,
};

const SHOWING_KEY = /^@showing\(\s*([_\p{L}][\p{L}\p{N}_-]*(?:@[\p{L}\p{N}_][\p{L}\p{N}_-]*)*)\s*\)$/u;

const found = new WeakMap<object, PresenceStyleBlocks>();

const presenceStyleBlocks = (styles: Record<string, unknown> | undefined): PresenceStyleBlocks => {
  const known = styles ? found.get(styles) : undefined;
  if (known) {
    return known;
  }
  const blocks = scanPresenceStyleBlocks(styles);
  if (styles) {
    found.set(styles, blocks);
  }
  return blocks;
};

export const presenceStyled = (
  styles: Record<string, unknown> | undefined,
  motion: PresenceStyleMotion,
  gateHolds: (name: string) => boolean,
): boolean => {
  const blocks = presenceStyleBlocks(styles);
  return blocks[motion] || Object.entries(blocks.showing).some(([name, gated]) => gated[motion] && gateHolds(name));
};

const scanPresenceStyleBlocks = (styles: Record<string, unknown> | undefined): PresenceStyleBlocks => {
  const blocks: PresenceStyleBlocks = { show: false, hide: false, showing: {} };
  const visit = (value: unknown, showing: string | undefined) => {
    if (value == null || typeof value !== "object") {
      return;
    }
    for (const [key, inner] of Object.entries(value)) {
      if (inner == null || typeof inner !== "object") {
        continue;
      }
      const gate = showing ?? SHOWING_KEY.exec(key)?.[1];
      for (const motion of ["show", "hide"] as const) {
        if (PRESENCE_BLOCKS[motion].test(key)) {
          if (gate) {
            (blocks.showing[gate] ??= { show: false, hide: false })[motion] = true;
          } else {
            blocks[motion] = true;
          }
        }
      }
      visit(inner, gate);
    }
  };
  for (const [name, style] of Object.entries(styles ?? {})) {
    if (!name.startsWith("$")) {
      visit(style, undefined);
    }
  }
  return blocks;
};
