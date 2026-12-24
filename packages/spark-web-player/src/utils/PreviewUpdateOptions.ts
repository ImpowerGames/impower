export interface PreviewUpdateOptions {
  speculative?: boolean;
  current?: () => boolean;
  playId?: number;
  landing?: { pending: boolean; id: number };
  onAccepted?: () => void;
}
