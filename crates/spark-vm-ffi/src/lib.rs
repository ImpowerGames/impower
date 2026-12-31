//! The C ABI through which a native host links the story VM.

extern crate alloc;

mod bytes;
#[cfg(test)]
mod fixture;
mod host;
mod status;
mod vm;

pub use bytes::{SparkBytes, SparkErrorBuffer};
pub use host::{SPARK_CONSOLE_CLOSED, SPARK_CONSOLE_OPEN, SPARK_LOG_INFO, SparkHost};
pub use status::SparkStatus;
pub use vm::{SparkVm, spark_vm_free, spark_vm_new, spark_vm_run, spark_vm_start};
