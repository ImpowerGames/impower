export interface MovieSource {
  src: string;
  fileSrc: string;
  loop: boolean;
  muted: boolean;
  preview?: boolean;
}

export const createMovieElement = (
  doc: Document,
  video: MovieSource,
): HTMLVideoElement => {
  const videoEl = doc.createElement("video");
  videoEl.className = "object";
  videoEl.setAttribute("playsinline", "");
  videoEl.setAttribute("data-src", video.fileSrc);
  if (video.preview) {
    videoEl.setAttribute("preload", "metadata");
  }
  videoEl.loop = video.loop;
  videoEl.muted = video.muted;
  if (video.muted) {
    videoEl.setAttribute("muted", "");
  }
  videoEl.style.setProperty("visibility", "visible");
  videoEl.crossOrigin = "anonymous";
  videoEl.setAttribute("src", video.src);
  return videoEl;
};

export const createVideoInstance = (doc: Document, video: MovieSource): HTMLElement => {
  const el = doc.createElement("span");
  el.className = "instance";
  el.appendChild(createMovieElement(doc, video));
  return el;
};

export const createVideoElement = (
  parent: HTMLElement,
  property: string,
  background: string,
  imageNames: string,
  video: MovieSource,
  applyStyle: (
    el: HTMLElement,
    style: Record<string, string | number | null>,
  ) => void,
): HTMLElement => {
  const el = createVideoInstance(parent.ownerDocument, video);
  el.setAttribute("image", imageNames);
  applyStyle(el, { [property]: background });
  parent.appendChild(el);
  return el;
};
