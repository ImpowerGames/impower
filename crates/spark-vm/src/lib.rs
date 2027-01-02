//! The story VM: values, the heap, the step loop, snapshots, saves and the interface native functions are written against.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod debug;
mod entries;
mod error;
#[cfg(test)]
mod fixture;
pub mod heap;
mod host;
mod literal;
pub mod native;
pub mod num;
mod reactive;
pub mod refs;
mod save;
mod search;
mod snapshot;
mod story_part;
pub mod value;
mod vm;

pub use debug::{
    Break, CallFrame, CallKind, InstructionStarts, SetVariableError, ThreadInfo, Variable,
    VariableScope, Watch, WatchCheck, WatchedCapture,
};
pub use error::{
    CallError, DeclarationDiagnostic, Diagnostic, GlobalError, HostWriteError, LinkError,
    SetGlobalError, SetProgramError, Severity, TrackedCallError, TrackedError, TrackedTextError,
};
pub use heap::Tracking;
pub use host::{Console, Host, LogLevel};
pub use literal::{Literal, LiteralEntry, LiteralTable};
pub use reactive::{Deps, OnError, TrackedCall, TrackedText};
pub use save::{Save, SaveHeader, SaveReadError};
pub use search::{Beats, DecisionCursors, Decisions, SiteCursor, Verdict, WriteSummary};
pub use snapshot::{
    BeatRecord, History, LoadSnapshotError, Placement, RestoreError, SaveHistory, SnapshotId,
    SnapshotKind,
};
pub use story_part::{
    ClauseValue, Clauses, CompiledDirective, CompiledTag, CompiledWith, DirectiveKind, StoryPart,
    Styles,
};
pub use value::SurfaceValue;
pub use vm::{
    Beat, Called, Choice, ChooseError, ChosenAgain, ConditionTaken, Declarations, Declared, Define,
    DefineError, DefineName, Ending, FrameLink, HostField, LineEnd, LoadError, LoadReport, Loaded,
    Menu, MenuTaken, Meter, ReseedError, RunOptions, RunResult, SaveAtError, SaveValue, SaveValues,
    SavedFrame, SavedLocal, SavedStory, SkipReason, SkippedValue, Standing, StartError,
    StartPreset, StartTarget, Started, Status, Stop, Strings, TunnelAtBase, Vm, VmOptions,
    WriteSaveError,
};
