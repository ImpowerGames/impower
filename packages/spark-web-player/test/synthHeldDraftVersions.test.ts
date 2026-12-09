import { describe, expect, it, vi } from "vitest";
import { parentHost, point } from "./synthHeldDraftHost";

const setup = () => parentHost({ versionAt: "request" });

describe("held draft playback during a parent edit", () => {
  it("rejects an already requested Play when audio activation completes after the edit", async () => {
    const { controller, shown, played, holdLookup, holdResume, resume, editParent } = setup();
    await controller.select(point);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(shown()?.draft?.audio?.samples[1]).toBe(440));
    const resumeAudio = holdResume();
    const playing = controller.play();
    await vi.waitFor(() => expect(resume).toHaveBeenCalledOnce());
    const releaseLookup = holdLookup();
    const selecting = controller.select(point);
    editParent();
    expect(shown()?.draft?.stale).toBe(true);
    resumeAudio();
    await playing;
    const afterEdit = [...played];
    releaseLookup();
    await selecting;
    expect(afterEdit).toEqual([]);
  });

  it.each([true, false])("keeps stale playback blocked with input before lookup reply = %s", async (inputBeforeReply) => {
    const { controller, shown, played, holdLookup, editParent } = setup();
    await controller.select(point);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(shown()?.draft?.audio?.samples[1]).toBe(440));
    const releaseLookup = holdLookup();
    const selecting = controller.select(point);
    editParent();
    expect(shown()?.draft?.stale).toBe(true);
    if (inputBeforeReply) controller.draftValues({ "envelope.attack": 0.03 });
    releaseLookup();
    await selecting;
    if (!inputBeforeReply) controller.draftValues({ "envelope.attack": 0.03 });
    await controller.play();
    expect(played).toEqual([]);
    expect(shown()?.draft?.stale).toBe(true);
    await controller.select(point);
    await vi.waitFor(() => expect(shown()?.draft?.audio?.samples[1]).toBe(880));
    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]![0]).toBeCloseTo(0.03, 5);
    expect(played[0]![1]).toBe(880);
  });
});
