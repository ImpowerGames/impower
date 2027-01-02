//! Test support that plays the cases of the VM corpus and compares what they record.

extern crate alloc;

mod case;
mod compare;
mod debug;
mod error;
mod faulting;
mod host;
mod names;
mod pack;
mod play;
mod ratchet;
mod record;
mod save_values;
mod track;

pub use case::{Area, Case, PackedUpdate, Step, areas, program, updates};
pub use compare::{Difference, Tolerance};
pub use error::CorpusError;
pub use faulting::faulting;
pub use host::{CorpusHost, LoggedLine};
pub use pack::{
    Body, BodyKind, ChoiceMark, Code, Function, LineMark, Packed, Scene, Statement, Write,
};
pub use play::{Failure, play};
pub use ratchet::{Violation, judge};
