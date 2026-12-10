import { SYNTH_TYPE } from "@impower/sparkdown/src/compiler/utils/synthDeclarationAt";
import type { SynthTarget } from "@impower/sparkdown/src/compiler/utils/synthInspection";
import type { DefinitionInspectorRegistration } from "../inspector/DefinitionInspector";
import { RenderSynthMessage } from "../main/workers/messages/RenderSynthMessage";
import { synthAuditionOf, synthPreparation } from "./resolveSynthAudition";
import { sharedRenders } from "./sharedRenders";
import { SynthInspector } from "./SynthInspector";
import { SynthPreviewController, type SynthPreviewState } from "./SynthPreviewController";

export const synthRegistration: DefinitionInspectorRegistration<SynthPreviewState, SynthPreviewController> = {
  type: SYNTH_TYPE,
  create: (context) => {
    const render = sharedRenders((synth, sampleRate) => context.request(RenderSynthMessage, { synth, sampleRate }));
    return new SynthPreviewController({
      lookup: (point) => context.lookup<SynthTarget>(point),
      sourceVersion: (uri) => context.sourceVersion(uri),
      sourceGeneration: (uri) => context.sourceGeneration(uri),
      render,
      context: () => context.audioContext(),
      sampleRate: () => context.sampleRate(),
      eligible: () => context.eligible(),
      edit: (params) => context.edit(params),
      apply: (params) => context.apply(params),
      audition: async (edit) => synthAuditionOf(await context.settle(edit, synthPreparation(edit.sampleRate, render))),
      resume: (point, explicit) => context.resume(point, explicit),
      change: (state) => context.change(state),
    });
  },
  Panel: ({ state, inspector, onBack }) => (
    <SynthInspector
      state={state}
      editor={inspector}
      onPlay={() => void inspector.play()}
      onBack={onBack}
      onTryNote={(frequency) => void inspector.playNote(frequency)}
      onPrepareNote={inspector.prepareNote}
    />
  ),
};
