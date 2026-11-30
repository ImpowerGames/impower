export interface PictureFramingValues {
  x: number;
  y: number;
  zoom: number;
}

export interface PictureView {
  x: number;
  ownX: number;
  y: number;
  ownY: number;
  zoom: number;
}

const decimal = (value: number) => String(Number(value.toFixed(6)));

const axis = (layerAt: number, ownAt: number, extent: "cqw" | "cqh") => {
  const layer = Number((layerAt * 100).toFixed(6));
  const own = Number((ownAt * 100).toFixed(6));
  const terms = [
    ...(layer === 0 ? [] : [{ value: layer, unit: extent }]),
    ...(own === 0 ? [] : [{ value: -own, unit: "%" }]),
  ];
  if (terms.length === 0) {
    return "0px";
  }
  if (terms.length === 1) {
    return `${decimal(terms[0]!.value)}${terms[0]!.unit}`;
  }
  const [first, second] = terms as [{ value: number; unit: string }, { value: number; unit: string }];
  const sign = second.value < 0 ? "-" : "+";
  return `calc(${decimal(first.value)}${first.unit} ${sign} ${decimal(Math.abs(second.value))}${second.unit})`;
};

export const getPictureView = (framing: PictureFramingValues | undefined): PictureView => {
  const { x, y, zoom } = framing ?? { x: 0.5, y: 0.5, zoom: 1 };
  return { x, ownX: 0.5 + zoom * (x - 0.5), y, ownY: 0.5 + zoom * (y - 0.5), zoom };
};

export const mixPictureViews = (from: PictureView, to: PictureView, progress: number): PictureView => {
  const mix = (a: number, b: number) => a + (b - a) * progress;
  return {
    x: mix(from.x, to.x),
    ownX: mix(from.ownX, to.ownX),
    y: mix(from.y, to.y),
    ownY: mix(from.ownY, to.ownY),
    zoom: mix(from.zoom, to.zoom),
  };
};

export const getViewPlacement = (view: PictureView): { translate: string; scale: string } => ({
  translate: `${axis(view.x, view.ownX, "cqw")} ${axis(view.y, view.ownY, "cqh")}`,
  scale: decimal(view.zoom),
});

export const getPicturePlacement = (
  framing: PictureFramingValues | undefined,
): { translate: string | null; scale: string | null } => {
  if (!framing) {
    return { translate: null, scale: null };
  }
  const placement = getViewPlacement(getPictureView(framing));
  return {
    translate: placement.translate,
    scale: framing.zoom === 1 ? null : placement.scale,
  };
};

export const writePlacement = (
  el: HTMLElement,
  placement: { translate: string | null; scale: string | null },
) => {
  for (const [property, value] of Object.entries(placement)) {
    if (value == null) {
      el.style.removeProperty(property);
    } else {
      el.style.setProperty(property, value);
    }
  }
};

export interface PlayedTravel {
  animation: Animation;
  drop: () => void;
}

interface Travel extends PlayedTravel {
  from: PictureView;
  to: PictureView;
  startsAt: number;
}

export interface TravelMove {
  write: object;
  index: number;
}

export interface TravelWatcher {
  started: (el: Element, move: TravelMove) => void;
  stopped: (el: Element, move: TravelMove) => void;
}

const watchers = new Set<TravelWatcher>();

export const watchTravels = (watcher: TravelWatcher): (() => void) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};

export const sameTravelMove = (a: TravelMove | undefined, b: TravelMove | undefined): boolean =>
  !!a && !!b && a.write === b.write && a.index === b.index;

interface ScheduledTravel {
  to: PictureView;
  write: object;
  index: number;
  startsAt: () => number;
  stop: () => void;
  played?: PlayedTravel;
}

const travels = new WeakMap<Element, Travel>();

const scheduled = new WeakMap<Element, ScheduledTravel[]>();

const resting = new WeakMap<Element, PictureView>();

const startOf = (el: Element, travel: PlayedTravel): number => {
  const start = travel.animation.startTime ?? el.ownerDocument.timeline?.currentTime ?? 0;
  return Number(start) + Number(travel.animation.effect?.getTiming().delay ?? 0);
};

export const pictureViewOf = (el: Element): PictureView => {
  const rest = resting.get(el) ?? getPictureView(undefined);
  const travel = travels.get(el);
  if (!travel) {
    return rest;
  }
  const state = travel.animation.playState;
  if (state === "idle") {
    return travel.from;
  }
  if (state === "finished") {
    return rest;
  }
  const progress = travel.animation.effect?.getComputedTiming().progress;
  return progress == null ? rest : mixPictureViews(travel.from, travel.to, progress);
};

export const pictureZoomReach = (el: Element): number => {
  const travel = travels.get(el);
  const views = [
    resting.get(el),
    travel?.from,
    travel?.to,
    ...(scheduled.get(el) ?? []).map((pending) => pending.to),
  ];
  return Math.max(1, ...views.flatMap((view) => (view && Number.isFinite(view.zoom) ? [view.zoom] : [])));
};

const stop = (travel: PlayedTravel) => {
  travel.drop();
  travel.animation.cancel();
};

const endCurrentTravel = (el: Element) => {
  const travel = travels.get(el);
  if (travel) {
    travels.delete(el);
    stop(travel);
  }
};

const endScheduledTravels = (el: Element, keep?: object) => {
  const kept: ScheduledTravel[] = [];
  for (const travel of scheduled.get(el) ?? []) {
    if (keep && travel.write === keep) {
      kept.push(travel);
    } else {
      travel.stop();
    }
  }
  if (kept.length > 0) {
    scheduled.set(el, kept);
  } else {
    scheduled.delete(el);
  }
};

const endTravel = (el: Element) => {
  endCurrentTravel(el);
  endScheduledTravels(el);
};

export const endTravelsWithin = (root: Element) => {
  endTravel(root);
  for (const el of Array.from(root.querySelectorAll(".instance"))) {
    endTravel(el);
  }
};

const lastScheduled = (el: Element): ScheduledTravel | undefined => {
  let last: ScheduledTravel | undefined;
  for (const travel of scheduled.get(el) ?? []) {
    if (!last || travel.startsAt() >= last.startsAt()) {
      last = travel;
    }
  }
  return last;
};

const headingTo = (el: Element): PictureView | undefined => {
  const last = lastScheduled(el);
  if (last) {
    return last.to;
  }
  const travel = travels.get(el);
  return travel && travel.animation.playState !== "finished" ? travel.to : undefined;
};

const sameView = (a: PictureView, b: PictureView) => {
  const first = getViewPlacement(a);
  const second = getViewPlacement(b);
  return first.translate === second.translate && first.scale === second.scale;
};

export const placePicture = (
  el: HTMLElement,
  framing: PictureFramingValues | undefined,
) => {
  const view = getPictureView(framing);
  const heading = headingTo(el);
  if (heading && sameView(heading, view)) {
    return;
  }
  endTravel(el);
  resting.set(el, view);
  el.classList.toggle("framed", Boolean(framing));
  writePlacement(el, getPicturePlacement(framing));
};

export const copyPictureState = (from: Element, to: Element) => {
  const view = resting.get(from);
  if (view) {
    resting.set(to, view);
  }
  const pending = scheduled.get(from);
  if (pending) {
    scheduled.set(
      to,
      pending.map((travel) => {
        const at = travel.startsAt();
        return { to: travel.to, write: travel.write, index: travel.index, startsAt: () => at, stop: () => {} };
      }),
    );
  }
};

export const travelAnimations = (el: Element): Animation[] => [
  ...(travels.has(el) ? [travels.get(el)!.animation] : []),
  ...(scheduled.get(el) ?? []).flatMap((travel) => (travel.played ? [travel.played.animation] : [])),
];

export const haltPicture = (el: HTMLElement) => {
  if (!travels.has(el) && !scheduled.has(el)) {
    return;
  }
  const view = pictureViewOf(el);
  endTravel(el);
  resting.set(el, view);
  writePlacement(el, getViewPlacement(view));
};

const frameAt = (el: HTMLElement, view: PictureView) => {
  resting.set(el, view);
  el.classList.add("framed");
  const placement = getViewPlacement(view);
  writePlacement(el, placement);
  return placement;
};

const beginTravel = (
  el: HTMLElement,
  to: PictureView,
  play: (keyframes: Keyframe[]) => PlayedTravel | undefined,
  startsAt?: number,
) => {
  const from = pictureViewOf(el);
  endCurrentTravel(el);
  const placement = frameAt(el, to);
  const played = play([getViewPlacement(from), placement]);
  if (played) {
    travels.set(el, { ...played, from, to, startsAt: startsAt ?? startOf(el, played) });
  }
};

export interface TravelPreview {
  move: TravelMove;
  apply: () => () => void;
}

export const scheduledTravelPreviews = (el: HTMLElement): TravelPreview[] => {
  const moves = (scheduled.get(el) ?? [])
    .map((travel, order) => ({ travel, at: travel.startsAt(), order }))
    .sort((a, b) => a.at - b.at || a.order - b.order)
    .map(({ travel }) => travel);
  return moves.map(({ to, write, index }) => ({
    move: { write, index },
    apply: () => {
      const view = resting.get(el);
      const framed = el.classList.contains("framed");
      const translate = el.style.getPropertyValue("translate") || null;
      const scale = el.style.getPropertyValue("scale") || null;
      frameAt(el, to);
      return () => {
        if (view) {
          resting.set(el, view);
        } else {
          resting.delete(el);
        }
        el.classList.toggle("framed", framed);
        writePlacement(el, { translate, scale });
      };
    },
  }));
};

export const travelPicture = (
  el: HTMLElement,
  framing: PictureFramingValues | undefined,
  play: (keyframes: Keyframe[]) => PlayedTravel | undefined,
  write: object,
) => {
  endScheduledTravels(el, write);
  beginTravel(el, getPictureView(framing), play);
};

export const scheduleTravel = (
  el: HTMLElement,
  framing: PictureFramingValues | undefined,
  travel: PlayedTravel,
  write: object,
): (() => void) => {
  endScheduledTravels(el, write);
  const move: TravelMove = { write, index: (scheduled.get(el) ?? []).filter((other) => other.write === write).length };
  const pending: ScheduledTravel = {
    to: getPictureView(framing),
    write,
    index: move.index,
    startsAt: () => startOf(el, travel),
    stop: () => {
      stop(travel);
      for (const watcher of watchers) watcher.stopped(el, move);
    },
    played: travel,
  };
  scheduled.set(el, [...(scheduled.get(el) ?? []), pending]);
  return () => {
    const waiting = scheduled.get(el) ?? [];
    if (!waiting.includes(pending)) {
      return;
    }
    const startsAt = pending.startsAt();
    const order = waiting.indexOf(pending);
    const later = waiting.filter((other, index) => {
      const otherStart = other.startsAt();
      return otherStart > startsAt || (otherStart === startsAt && index > order);
    });
    for (const other of waiting) {
      if (other !== pending && !later.includes(other)) {
        other.stop();
      }
    }
    if (later.length > 0) {
      scheduled.set(el, later);
    } else {
      scheduled.delete(el);
    }
    const current = travels.get(el);
    if (current && current.startsAt > startsAt) {
      pending.stop();
      return;
    }
    beginTravel(
      el,
      pending.to,
      (keyframes) => {
        (travel.animation.effect as KeyframeEffect | null)?.setKeyframes(keyframes);
        return travel;
      },
      startsAt,
    );
    for (const watcher of watchers) watcher.started(el, move);
  };
};
