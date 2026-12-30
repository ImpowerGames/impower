//! The Luau libraries and the Sparkdown builtins, written against the native-function interface of `spark-vm`.

#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod arguments;
mod base;
mod bit32;
#[cfg(test)]
mod fixture;
mod library;
mod math;
mod os;
mod story;
mod string;
mod table;
mod utf8;

pub use library::library;
