//! The compact binary form in which what a call is given and what it returns cross the boundary, shared by the wasm layer and the C ABI.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod failure;
pub mod input;
pub mod result;
mod writer;

pub use failure::{ProgramFailure, SaveFailure, UpdateFailure};
