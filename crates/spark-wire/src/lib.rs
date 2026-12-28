//! The compact binary form in which options and results cross the boundary, shared by the wasm layer and the C ABI.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod failure;
pub mod result;
mod writer;

pub use failure::ProgramFailure;
