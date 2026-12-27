//! The packed program: its addresses, its decoded instructions, the reader, updates and validation.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod address;
mod chunk;
mod error;
mod instruction;
mod reader;
mod table;
mod update;
mod validate;
