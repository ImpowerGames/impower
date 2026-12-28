//! The story VM: values, the heap, the step loop, snapshots, saves and the interface native functions are written against.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod debug;
mod error;
mod heap;
mod host;
mod literal;
pub mod native;
pub mod num;
mod reactive;
mod refs;
mod save;
mod search;
mod snapshot;
mod value;
mod vm;

pub use error::{DeclarationDiagnostic, Diagnostic, LinkError, Severity};
pub use heap::TableId;
pub use host::{Host, LogLevel};
pub use value::{StoryPart, SurfaceValue};
pub use vm::{Beat, ConditionTaken, Declared, Ending, RunResult, Standing, Status, Stop, Vm};
