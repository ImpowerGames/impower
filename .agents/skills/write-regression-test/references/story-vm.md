# Test the story VM

A test makes its VM through `packages/sparkdown/test/vmUnderTest.ts`, or its game through `packages/spark-engine/test/harness/gameUnderTest.ts`, so one setting chooses the VM for every test. It reads the story with `packages/sparkdown/test/vmReads.ts` or the surface of `packages/sparkdown/src/vm/`, never through a module of `packages/sparkdown/src/ts-vm/`. A test that needs such a module takes a line in `corpus/vm-ties.jsonl`, and `packages/sparkdown/test/vmTies.test.ts` fails until it has one.

A test of what the VM does is recorded as a case of the VM corpus. "Adding a case" in `corpus/README.md` gives the steps: the folder and harness for each kind of case, recording, the marks, an exemption and the replay.
