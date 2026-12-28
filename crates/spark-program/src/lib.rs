//! The packed program: its addresses, its decoded instructions, the reader, updates and validation.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod address;
mod chunk;
mod chunk_part;
mod contents;
mod data;
mod decode;
mod error;
mod file;
#[cfg(test)]
mod fixture;
mod instruction;
mod intrinsic;
mod json;
mod keyed;
mod location;
mod program;
mod reader;
mod sequence;
mod story_part;
mod struct_definition;
mod symbol;
mod table;
mod update;
mod validate;

pub use address::{Address, ChunkId};
pub use chunk::{Block, BlockForm, Chunk, Export, LineRow, Reference};
pub use chunk_part::{ChunkPart, ChunkParts};
pub use contents::RunFile;
pub use data::{Data, Datum, Entries, Values};
pub use error::{Part, ProgramError};
pub use instruction::{
    AlternatorPlace, Assignment, CallResult, CalleePlace, CaptureForm, ChoiceForm, Constant,
    CountForm, Decision, DivertArguments, DoneForm, Instruction, Keep, LastValue, LeaveTo,
    LineStart, Mark, NativeForm, PointerScope, ReceiverPlace, StrForm, TableForm, Truth,
};
pub use intrinsic::IntrinsicOp;
pub use location::SourceLocation;
pub use program::Program;
pub use sequence::{Place, Sequence, SequenceId};
pub use symbol::{Definition, SymbolId, SymbolKind};
pub use table::{NumberIndex, NumberTable, StringIndex, StringTable};
pub use update::UpdateError;
