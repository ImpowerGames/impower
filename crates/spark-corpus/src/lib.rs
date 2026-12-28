//! Test support that plays the cases of the VM corpus and compares what they record.

extern crate alloc;

mod case;
mod compare;
mod error;
mod host;
mod play;
mod ratchet;
mod record;

pub use case::{Area, Case, Step, areas, corpus_root, program};
pub use compare::{Difference, first_difference};
pub use error::CorpusError;
pub use host::CorpusHost;
pub use play::{Failure, play};
pub use ratchet::{Violation, judge, listed, violations};
