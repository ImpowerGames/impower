//! The VM as a JavaScript caller holds it, and the function that makes one.
//!
//! Every call answers with one buffer in the wire form of `spark-wire`, which the caller decodes into the result of the VM's surface, and takes its options and its arguments as such buffers. A program that is refused is an answer like any other, and [`Made`] carries the VM only when one was made. A call throws where the bytes it is given are not in that form, with nothing done, and in two more cases, each time after the VM's own call has returned, so that no exception unwinds a frame of the VM: a call on a VM that is in the middle of another call, which only a host function can make, and a call during which a host function threw, which throws what that function threw. The VM plays on after either. Making a VM is such a call too, since it runs the program's declarations: where a host function threw while they ran, [`create_vm`] throws what it threw and hands no VM over. `packages/sparkdown/test/rust-vm/wasmCase.test.ts` is the example that runs: it makes a VM of a corpus case's program, plays it, and plays a host that calls back and a host that throws.

#![expect(
    clippy::disallowed_types,
    reason = "wasm-bindgen holds each exported struct in an `Rc`, and the guard that answers a call from inside a call is a `RefCell` whose borrow is only ever tried, so it cannot panic; a JavaScript value never leaves its thread"
)]

use alloc::sync::Arc;
use alloc::vec::Vec;
use core::cell::RefCell;

use spark_program::Program;
use spark_vm::{ChooseError, Vm};
use spark_wire::{ProgramFailure, input, result};
use wasm_bindgen::prelude::wasm_bindgen;
use wasm_bindgen::{JsError, JsValue};

use crate::host::{CatchingHost, JsHost};

/// What a call throws when a host function made it from inside another call of the same VM.
const NOT_REENTRANT: &str =
    "A host function called the story VM that is calling it, and a VM is not re-entrant.";

/// A story VM over one program.
#[wasm_bindgen]
pub struct WasmVm {
    vm: RefCell<Vm<CatchingHost>>,
}

impl WasmVm {
    /// Makes one call on the VM, which is in that call until it returns.
    fn call<T>(&self, call: impl FnOnce(&mut Vm<CatchingHost>) -> T) -> Result<T, JsValue> {
        let Ok(mut vm) = self.vm.try_borrow_mut() else {
            return Err(JsError::new(NOT_REENTRANT).into());
        };
        let answer = call(&mut vm);
        vm.host_mut().take_thrown().map_or(Ok(answer), Err)
    }
}

#[wasm_bindgen]
impl WasmVm {
    /// Places the story at `target`, in wire form, with nothing on its stack, and gives in wire form that it did, or why it did not. No bytes name the beginning.
    ///
    /// # Errors
    ///
    /// Throws when `target` is not in wire form, and when a host function calls it from inside another call of this VM.
    pub fn start(&self, target: &[u8]) -> Result<Vec<u8>, JsValue> {
        let target = input::start_target(target).map_err(JsError::from)?;
        self.call(|vm| result::started(&vm.start(&target.target())))
    }

    /// Takes the choice at `index` of the menu that the story shows, and gives -1. Where it takes none it gives how many choices the menu has, which is 0 where the story shows no menu, since a menu always has one.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn choose(&self, index: u32) -> Result<i32, JsValue> {
        self.call(|vm| match vm.choose(index as usize) {
            Ok(()) => -1,
            Err(ChooseError::NoMenu) => 0,
            Err(ChooseError::NoSuchChoice { choices }) => {
                i32::try_from(choices).unwrap_or(i32::MAX)
            }
        })
    }

    /// Stops the story where it stands.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn end(&self) -> Result<(), JsValue> {
        self.call(Vm::end)
    }

    /// Makes the story anew under `seed`, or under a seed taken from the host's time where it is given none, and gives what the program's declarations raised in wire form. A seed is a whole number, and one past 64 bits is the last on its side.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM, and throws what a host function threw while the declarations ran, once they have run to their end.
    pub fn reset(&self, seed: Option<f64>) -> Result<Vec<u8>, JsValue> {
        let seed = seed.map(|seed| seed as i64);
        self.call(|vm| result::declared(&vm.reset(seed)))
    }

    /// The addresses at which the frames of the story's threads go on, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn stack(&self) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::stack(&vm.stack()))
    }

    /// Where the story stands, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn standing(&self) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::standing(&vm.standing()))
    }

    /// Runs the story as `options`, in wire form, ask, until it finishes a line, reaches a limit or stops, and gives the run's result in wire form. No bytes ask for a run with no limit.
    ///
    /// # Errors
    ///
    /// Throws when `options` are not in wire form, when a host function calls it from inside another call of this VM, and throws what a host function threw during the run, once the run has returned.
    pub fn run(&self, options: &[u8]) -> Result<Vec<u8>, JsValue> {
        let options = input::run_options(options).map_err(JsError::from)?;
        self.call(|vm| result::run(&vm.run(&options)))
    }

    /// Runs the function `name` to its return with `arguments`, a list of values in wire form, and gives what the call returned in wire form.
    ///
    /// # Errors
    ///
    /// Throws when `arguments` are not in wire form, when a host function calls it from inside another call of this VM, and throws what a host function threw during the call, once the call has returned.
    #[wasm_bindgen(js_name = call)]
    pub fn call_function(&self, name: &str, arguments: &[u8]) -> Result<Vec<u8>, JsValue> {
        let arguments = input::values(arguments).map_err(JsError::from)?;
        self.call(|vm| result::called(&vm.call(name, &arguments)))
    }

    /// What the global `name` holds, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn global(&self, name: &str) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::global(&vm.global(name)))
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

/// Makes a VM that plays the packed program `program` as `options`, in wire form, ask, and reaches its environment through `host`. No bytes ask for a VM's defaults. Making a VM runs the program's declarations, which call the host as a run does: its `progress` once in every 1,024 instructions.
///
/// # Errors
///
/// Throws when `options` are not in wire form, and throws what a host function threw while the declarations ran, once they have run to their end. The VM that was made is then dropped, and the caller is handed none.
#[wasm_bindgen(js_name = createVm)]
pub fn create_vm(program: &[u8], options: &[u8], host: JsHost) -> Result<Made, JsValue> {
    let options = input::vm_options(options).map_err(JsError::from)?;
    let made = Program::from_bytes(program)
        .map_err(ProgramFailure::from)
        .and_then(|program| {
            let library = Arc::new(spark_stdlib::library());
            Vm::new(Arc::new(program), library, CatchingHost::new(host), options)
                .map_err(ProgramFailure::from)
        });
    match made {
        Ok((mut vm, declared)) => match vm.host_mut().take_thrown() {
            Some(thrown) => Err(thrown),
            None => Ok(Made {
                vm: Some(WasmVm {
                    vm: RefCell::new(vm),
                }),
                answer: result::made(Ok(&declared)),
            }),
        },
        Err(failure) => Ok(Made {
            vm: None,
            answer: result::made(Err(&failure)),
        }),
    }
}
