//! The packed program: its addresses, its decoded instructions, the reader, updates and validation.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod address;
mod chunk;
mod error;
#[cfg(test)]
mod fixture;
mod instruction;
mod program;
mod reader;
mod sequence;
mod table;
mod update;
mod validate;

pub use address::{Address, ChunkId};
pub use chunk::Chunk;
pub use error::{Part, ProgramError};
pub use instruction::{Instruction, StrForm, StringIndex};
pub use program::Program;
pub use sequence::{Sequence, SequenceId};
pub use table::StringTable;
