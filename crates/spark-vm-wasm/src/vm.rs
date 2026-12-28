//! The VM as a JavaScript caller holds it, and the function that makes one.
//!
//! Every call answers with one buffer in the wire form of `spark-wire`, which the caller decodes into the result of the VM's surface. Nothing here throws: a program that is refused is an answer like any other, and [`Made`] carries the VM only when one was made.

#![expect(
    clippy::disallowed_types,
    reason = "wasm-bindgen holds each exported struct in an `Rc`, and a JavaScript value never leaves its thread"
)]

use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::Program;
use spark_vm::Vm;
use spark_wire::{ProgramFailure, result};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::host::JsHost;

/// A story VM over one program.
#[wasm_bindgen]
pub struct WasmVm {
    vm: Vm<JsHost>,
}

#[wasm_bindgen]
impl WasmVm {
    /// Places the story at its beginning with nothing on its stack.
    pub fn start(&mut self) {
        self.vm.start();
    }

    /// Where the story stands, in wire form.
    #[must_use]
    pub fn standing(&self) -> Vec<u8> {
        result::standing(&self.vm.standing())
    }

    /// Runs the story until it finishes a line or stops, and gives the run's result in wire form.
    pub fn run(&mut self) -> Vec<u8> {
        result::run(&self.vm.run())
    }
}

/// What [`create_vm`] made of a program.
#[wasm_bindgen]
pub struct Made {
    vm: Option<WasmVm>,
    answer: Vec<u8>,
}

#[wasm_bindgen]
impl Made {
    /// What making the VM returned, in wire form: what the program's declarations raised, or why no VM was made.
    #[must_use]
    pub fn answer(&self) -> Vec<u8> {
        self.answer.clone()
    }

    /// Takes the VM. There is none when the answer is a failure, and none once it has been taken.
    pub fn vm(&mut self) -> Option<WasmVm> {
        self.vm.take()
    }
}

/// Makes a VM that plays the packed program `program` and reaches its environment through `host`.
#[wasm_bindgen(js_name = createVm)]
#[must_use]
pub fn create_vm(program: &[u8], host: JsHost) -> Made {
    let made = Program::from_bytes(program)
        .map_err(ProgramFailure::from)
        .and_then(|program| {
            let library = Arc::new(spark_stdlib::library());
            Vm::new(Arc::new(program), library, host).map_err(ProgramFailure::from)
        });
    match made {
        Ok((vm, declared)) => Made {
            vm: Some(WasmVm { vm }),
            answer: result::made(Ok(&declared)),
        },
        Err(failure) => Made {
            vm: None,
            answer: result::made(Err(&failure)),
        },
    }
}
