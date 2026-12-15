import type { ProjectStorageStatus } from "@impower/spark-editor-protocol/src/types";

export type SaveStatus = {
  text: string;
  tone: "saved" | "neutral" | "pending" | "error";
};

export const DEVICE_STORAGE_COPY = {
  statusTitle: "Where this project is stored",
  marker: "This browser may clear it when space runs low",
  where: "Stored in this browser only.",
  persisted: "This browser keeps it until its site data is cleared.",
  notPersisted:
    "The browser can clear it when space runs low, so keep a copy somewhere safer:",
  keep: "Keep on this device",
  keepDetail: "Ask this browser not to clear it.",
  keepRefused:
    "This browser did not agree to keep it. Export a backup to keep a copy.",
  install: "Install as an app",
  installDetail: "Installed apps keep their work longer.",
  homeScreen: "Add to Home Screen, so Safari keeps your work",
  homeScreenDetail: "Tap Share, then Add to Home Screen.",
  export: "Export a backup",
  exportDetail: "Download every script and asset as a .zip.",
  exportFailed: "The project could not be exported. Try again.",
} as const;

const STORAGE_STATUS: Record<ProjectStorageStatus, SaveStatus> = {
  cached: { text: "Draft saved", tone: "saved" },
  loading: { text: "Loading…", tone: "neutral" },
  importing: { text: "Importing…", tone: "neutral" },
  exporting: { text: "Exporting…", tone: "neutral" },
  load_error: { text: "Draft not saved", tone: "error" },
  import_error: { text: "Draft not saved", tone: "error" },
  export_error: { text: "Could not export project", tone: "error" },
};

export const saveStatusOf = (
  status: ProjectStorageStatus | undefined,
  progress?: { loaded: number; total: number } | null,
): SaveStatus | null => {
  if (progress) {
    return { text: `Adding ${progress.loaded} of ${progress.total}…`, tone: "pending" };
  }
  return status ? STORAGE_STATUS[status] : null;
};

export const localSaveLabel = (status: ProjectStorageStatus | undefined): string =>
  status === "load_error" || status === "import_error"
    ? "Not saved locally"
    : "Saved locally";
