//! The wasm layer through which JavaScript hosts run the story VM.

extern crate alloc;

mod host;
mod vm;

pub use host::JsHost;
pub use vm::{Made, WasmVm, create_vm};
