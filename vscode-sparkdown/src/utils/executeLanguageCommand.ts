import { bytesToBase64 } from "@impower/sparkdown/src/thumbnails/composeThumbnail";
import { IMAGE_HEADER_BYTES, imageSizeOf, type ImageSize } from "@impower/sparkdown/src/workspace/utils/imageSize";
import * as vscode from "vscode";
import { type LSPAny } from "vscode-languageserver-protocol";
import { SparkdownPreviewGamePanelManager } from "../managers/SparkdownPreviewGamePanelManager";
import { getEditor } from "./getEditor";
import { getOpenTextDocument } from "./getOpenTextDocument";

const getFileText = async (uri: string) => {
  const buffer = await vscode.workspace.fs.readFile(vscode.Uri.parse(uri));
  const text = new TextDecoder("utf-8").decode(buffer);
  return text;
};

// workaround(vscode): the hover markdown sanitizer strips vscode-vfs: and related image schemes, so previews are inlined as base64 data: URIs (https://github.com/microsoft/vscode/blob/main/src/vs/base/browser/markdownRenderer.ts)
const getFileBytes = async (uri: string) => {
  const buffer = await vscode.workspace.fs.readFile(vscode.Uri.parse(uri));
  return bytesToBase64(buffer);
};

const imageSizes = new Map<string, { stamp: string; size: Promise<ImageSize | null> }>();

const readImageSize = async (fileUri: vscode.Uri) => {
  const buffer = await vscode.workspace.fs.readFile(fileUri);
  return imageSizeOf(buffer.subarray(0, IMAGE_HEADER_BYTES)) ?? null;
};

const getFileImageSize = async (uri: string) => {
  const fileUri = vscode.Uri.parse(uri);
  const stat = await vscode.workspace.fs.stat(fileUri);
  const stamp = `${stat.mtime}:${stat.size}`;
  const known = imageSizes.get(uri);
  if (known?.stamp === stamp) {
    return known.size;
  }
  const size = readImageSize(fileUri);
  imageSizes.set(uri, { stamp, size });
  size.catch(() => {
    if (imageSizes.get(uri)?.size === size) imageSizes.delete(uri);
  });
  return size;
};

const getFileSrc = (uri: string) => {
  if (SparkdownPreviewGamePanelManager.instance.panel?.webview) {
    return SparkdownPreviewGamePanelManager.instance.panel.webview
      .asWebviewUri(vscode.Uri.parse(uri))
      .toString();
  } else {
    return uri;
  }
};

const getFileVersion = async (uri: string) => {
  const doc = getEditor(uri)?.document ?? (await getOpenTextDocument(uri));
  if (doc) {
    return doc.version;
  }
  return null;
};

const getFileLanguageId = async (uri: string) => {
  const doc = getEditor(uri)?.document ?? (await getOpenTextDocument(uri));
  if (doc) {
    return doc.languageId;
  }
  return null;
};

const readAnalysisArtifact = (extensionUri: vscode.Uri, name: string) =>
  vscode.workspace.fs.readFile(vscode.Uri.joinPath(extensionUri, "out", "workers", name));

export const executeLanguageCommand = async <T>(
  params: {
    command: string;
    arguments?: LSPAny[];
  },
  extensionUri?: vscode.Uri,
): Promise<T | undefined> => {
  if (params.command === "sparkdown.readAnalysisArtifact" && extensionUri) {
    const [name] = params.arguments || [];
    if (typeof name === "string") {
      return readAnalysisArtifact(extensionUri, name) as T;
    }
  }
  if (params.command === "sparkdown.getFileText") {
    const [uri] = params.arguments || [];
    if (uri && typeof uri === "string") {
      return getFileText(uri) as T;
    }
  }
  if (params.command === "sparkdown.getFileSrc") {
    const [uri] = params.arguments || [];
    if (uri && typeof uri === "string") {
      return getFileSrc(uri) as T;
    }
  }
  if (params.command === "sparkdown.getFileBytes") {
    const [uri] = params.arguments || [];
    if (uri && typeof uri === "string") {
      return getFileBytes(uri) as T;
    }
  }
  if (params.command === "sparkdown.getFileImageSize") {
    const [uri] = params.arguments || [];
    if (uri && typeof uri === "string") {
      return getFileImageSize(uri).catch(() => null) as T;
    }
  }
  if (params.command === "sparkdown.getFileVersion") {
    const [uri] = params.arguments || [];
    if (uri && typeof uri === "string") {
      return getFileVersion(uri) as T;
    }
  }
  if (params.command === "sparkdown.getFileLanguageId") {
    const [uri] = params.arguments || [];
    if (uri && typeof uri === "string") {
      return getFileLanguageId(uri) as T;
    }
  }
  if (params.command === "sparkdown.inspect") {
    const [struct] = params.arguments || [];
    console.log(struct);
    return null as T;
  }
  return undefined;
};
