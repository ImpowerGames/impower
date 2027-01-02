# Asset module architecture

`AssetModule` (`packages/spark-engine/src/game/modules/assets/classes/AssetModule.ts`) implements the engine side of the preloading, residency-pin, and draw-ahead contracts specified in [Asset preloading and unloading](./asset-preloading-spec.md). As part of the engine module decomposition (I-3473, slice I-3476), `AssetModule` is a thin `Module` coordinator over three state-isolated collaborators that communicate across subsystem boundaries strictly through narrow structural ports.

`packages/spark-engine/test/assets/assetModuleDecomposition.test.ts` holds this specification to the source tree and `eslint.config.js`: every collaborator path, port interface, and ESLint import or size boundary listed here is checked against the repository files.

## Collaborator DAG

```mermaid
flowchart TD
  AsM["AssetModule.ts: Thin Module facade and narrow cross-module port wiring"]
  APC["AssetPinCoordinator.ts: Beat, layout, preview, restore and scene-load pin sets, timeouts, progress"]
  SAP["SceneAssetPredictor.ts: Pure beat index, play and preview lookahead windows, drawAheadPictures"]
  AIR["AssetItemResolver.ts: Pure AssetItem resolution (image, layered, video, font, audio) and config"]

  AsM --> APC
  AsM --> SAP
  AsM --> AIR
  APC --> AIR
  SAP --> AIR
```

## Collaborators and owned state

| Collaborator | Path | Port / Host | Owned state | Responsibilities |
| --- | --- | --- | --- | --- |
| `AssetItemResolver` | `packages/spark-engine/src/game/modules/assets/resolve/AssetItemResolver.ts` | `AssetCatalogPort` | `_fontNamesByLayout` | Normalizes `AssetsConfig` (`parseAssetsConfig`) and resolves `AssetItem` descriptors for images, layered image files, videos, layout fonts, audio tracks, beats (`itemsForBeats`), and beat instructions (`imageNamesOf`). |
| `SceneAssetPredictor` | `packages/spark-engine/src/game/modules/assets/predict/SceneAssetPredictor.ts` | `PicturePreviewPort` | `_beatIndex`, `_effectScales`, `_drawContent` | Computes per-flow beat indices (`beatIndexFor`), the assets of the beats ahead and of the scenes after them, in play and in the stopped preview (`predictFrom`), and merged canvas draw-ahead runs (`drawAheadPictures`, `predictRuns`, `loadedSuccessorRoutes`, `mergeDrawAheadRuns`, `effectScale`, `drawContent`). |
| `AssetPinCoordinator` | `packages/spark-engine/src/game/modules/assets/pins/AssetPinCoordinator.ts` | `AssetTransportHost` | `_loadPins`, `_layoutPins`, `_retiringPins`, `_retiredLayouts`, `_pendingBeatPins`, `_keptBeatPins`, `_reachedLoads`, `_shownLoads`, `_predicted`, `_predictedAfter`, `_linesShown`, `_hinted`, `_hintAnswer`, `_restorePending`, `_previewWait`, `_previewGates`, `_previewPins`, `_abandonedPins`, `_progress`, `_activeLoadPins`, `_warned` | Owns residency pin lifecycles, timeout-raced `ensureResident` gates (`prepareBeat`, `prepareLayout`, `retireLayout`, `gateRestore`, `gatePreviewBeat`, which waits for the beat's sounds beside its pictures), abandoned-gate cleanup, the prediction sent to the page (`predict`), with the scenes a previewed `load` names, the worker hint that stands in its place until a beat displays (`acceptHint`, `answerHint`), scene-stack `load:` pin eviction (`dropUnstackedScenePins`), `runLoad` progress aggregation (`recordProgress`), and `releaseAll` teardown. |
| `AssetModule` | `packages/spark-engine/src/game/modules/assets/classes/AssetModule.ts` | `Module` (`Game`) | `_destroyed` | Wires `AssetCatalogPort`, `PicturePreviewPort`, and `AssetTransportHost` to `Game`, `UIModule`, `AudioModule`, and `WorldModule`, emits `ConfigureAssetsMessage` and `DrawAheadMessage`, and preserves the public `AssetModule` surface (`AssetsState`, `AssetsMessageMap`, and `packages/spark-engine/src/game/modules/assets/index.ts`). |

## Narrow structural ports

- `AssetCatalogPort` (`packages/spark-engine/src/game/modules/assets/resolve/AssetItemResolver.ts`): `getImageSrcsByName`, `layeredImageFiles`, `getFontNamesForLayout`, `layoutsShownWith`, `clearedPictureNames`, `resolveAudioLoadParams`, `videos`, `fonts`, and `rawAssetsConfig`.
- `PicturePreviewPort` (`packages/spark-engine/src/game/modules/assets/predict/SceneAssetPredictor.ts`): `program`, `locator`, `context`, `layerFallback`, `isSceneLoadPinned`, `queuedBeats`, `shown`, `showing`, `standing`, `stylePictures`, `getFraming`, `effectScale`, and `predictPicture`.
- `AssetTransportHost` (`packages/spark-engine/src/game/modules/assets/pins/AssetPinCoordinator.ts`): `destroyed`, `silent`, `previewing`, `skipping`, `timed`, `media`, `sceneAssets`, `hasWorld`, `loadWorld`, `beginLoading`, `updateLoading`, `endLoading`, `nextTriggerId`, `enableTrigger`, `epoch`, `now`, `setTimeout`, and `emit`.

## Enforced ESLint boundaries

`eslint.config.js` and `test/eslint.config.test.mjs` enforce four permanent architectural guards across `packages/spark-engine/src/game/modules/assets/` (with zero entries in the I-3461 ratchet baseline):

| Scope | Rule | Guarantee |
| --- | --- | --- |
| `packages/spark-engine/src/game/modules/assets/**/*.ts` | `max-lines: 900`, `max-lines-per-function: 100`, `complexity: 25`, `max-params: 7` | Every coordinator, collaborator, message, type, and utility stays within the I-3461 size and complexity ceilings without inline suppression. |
| `packages/spark-engine/src/game/modules/assets/{resolve,predict,pins}/**` | Upward coordinator ban (`no-restricted-syntax`) | Collaborators cannot import `AssetModule`, `Game`, `UIModule`, `AudioModule`, `WorldModule`, `InterpreterModule`, or `CoreModule`. |
| `packages/spark-engine/src/game/modules/assets/{resolve,predict}/**` | Pure collaborator ban (`no-restricted-syntax`) | Pure resolvers and predictors cannot import `Connection`, `Module`, `@impower/jsonrpc`, or request/notification `*Message` classes, aside from type-only `DrawAheadPicture` from `DrawAheadMessage`. |
| `packages/spark-engine/src/game/modules/assets/classes/AssetModule.ts` | Reverse utility ban (`no-restricted-syntax`) | `AssetModule.ts` cannot import `loadingBeats`, `pictureRuns`, or `predictedBeats` directly; lookahead and scene-load math stays inside the collaborators. |
