//! The story VM: values, the heap, the step loop, snapshots, saves and the interface native functions are written against.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod debug;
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
pub mod value;
mod vm;

pub use error::{CallError, DeclarationDiagnostic, Diagnostic, GlobalError, LinkError, Severity};
pub use host::{Host, LogLevel};
pub use literal::{Literal, LiteralEntry, LiteralTable};
pub use value::{StoryPart, SurfaceValue};
pub use vm::{
    Beat, Called, ConditionTaken, Declared, Ending, RunOptions, RunResult, Standing, Status, Stop,
    Vm,
};
