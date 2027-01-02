//! The VM as a JavaScript caller holds it, and the function that makes one.
//!
//! Every call answers with one buffer in the wire form of `spark-wire`, which the caller decodes into the result of the VM's surface, and takes its options and its arguments as such buffers. A program that is refused is an answer like any other, and [`Made`] carries the VM only when one was made. A call throws where the bytes it is given are not in that form, with nothing done, and in two more cases, each time after the VM's own call has returned, so that no exception unwinds a frame of the VM: a call on a VM that is in the middle of another call, which only a host function can make, and a call during which a host function threw, which throws what that function threw. The VM plays on after either. Making a VM is such a call too, since it runs the program's declarations: where a host function threw while they ran, [`create_vm`] throws what it threw and hands no VM over. `packages/sparkdown/test/rust-vm/wasmCase.test.ts` is the example that runs: it makes a VM of a corpus case's program, plays it, and plays a host that calls back and a host that throws.

#![expect(
    clippy::disallowed_types,
    reason = "wasm-bindgen holds each exported struct in an `Rc`, and the guard that answers a call from inside a call is a `RefCell` whose borrow is only ever tried, so it cannot panic; a JavaScript value never leaves its thread"
)]

use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;
use core::cell::RefCell;

use spark_program::{Address, Program};
use spark_vm::refs::SetEntryError;
use spark_vm::{
    ChooseError, Declared, DefineError, LoadSnapshotError, OnError, Placement, RestoreError, Save,
    SaveAtError, SnapshotId, SnapshotKind, Tracking, VariableScope, Vm, VmOptions,
};
use spark_wire::input::InputError;
use spark_wire::{ProgramFailure, SaveFailure, UpdateFailure, input, result};
use wasm_bindgen::prelude::wasm_bindgen;
use wasm_bindgen::{JsError, JsValue};

use crate::host::{CatchingHost, JsHost};

/// What a call throws when a host function made it from inside another call of the same VM.
const NOT_REENTRANT: &str =
    "A host function called the story VM that is calling it, and a VM is not re-entrant.";

/// The address that `number` is, or `None` for a number that is none.
fn address_of(number: f64) -> Option<Address> {
    let whole = number as i64;
    Address::from_number(whole).filter(|address| number_of(*address) == number)
}

/// The number that `address` is for a JavaScript caller, which a double holds exactly.
const fn number_of(address: Address) -> f64 {
    address.to_number() as f64
}

/// A story VM over one program.
#[wasm_bindgen]
pub struct WasmVm {
    vm: RefCell<Vm<CatchingHost>>,
    /// What a sibling that is given no options is made with.
    options: VmOptions,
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
    /// Gives the VM the next version of its program, which the packed update `update` makes of the one it plays, and gives in wire form whether the program's declarations ran again and what they raised, or why the VM keeps the program it has.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM, and throws what a host function threw while the declarations ran, once they have run to their end.
    #[wasm_bindgen(js_name = setProgram)]
    pub fn set_program(&self, update: &[u8]) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| {
            let set = vm.set_program(update).map_err(UpdateFailure::from);
            result::program_set(set.as_ref())
        })
    }

    /// Makes another VM over the program that this one holds, which calls the functions of `host`, with `options` in wire form or else with the options of this one.
    ///
    /// # Errors
    ///
    /// Throws when `options` are not in wire form, when a host function calls it from inside another call of this VM, and what a function of `host` threw while the declarations ran, once they have run to their end.
    pub fn sibling(&self, options: Option<Vec<u8>>, host: JsHost) -> Result<Made, JsValue> {
        let options = options.map(|options| input::vm_options(&options));
        let options = options.transpose().map_err(JsError::from)?;
        let options = options.unwrap_or(self.options);
        let (sibling, declared) = self.call(|vm| vm.sibling(CatchingHost::new(host), options))?;
        Made::of(sibling, options, &declared)
    }

    /// Places the story at `target`, in wire form, with nothing on its stack, and gives in wire form that it did and what the start did beside that, or why it did not. No bytes name the beginning. The story starts from what its declarations give it and the values of `preset`, in wire form, where there is one.
    ///
    /// # Errors
    ///
    /// Throws when `target` or `preset` is not in wire form, when a host function calls it from inside another call of this VM, and what a host function threw while the declarations ran, once they have run to their end.
    pub fn start(&self, target: &[u8], preset: Option<Vec<u8>>) -> Result<Vec<u8>, JsValue> {
        let target = input::start_target(target).map_err(JsError::from)?;
        let preset = preset.map(|preset| input::start_preset(&preset));
        let preset = preset.transpose().map_err(JsError::from)?;
        self.call(|vm| result::started(&vm.start(&target.target(), preset.as_ref())))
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

    /// Gives a story that is as its declarations left it the seed `seed`, without running them again, and gives in wire form that it did, or why it did not. A seed is a whole number, and one past 64 bits is the last on its side.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn reseed(&self, seed: f64) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::reseeded(vm.reseed(seed as i64)))
    }

    /// What the story holds under the keys an editor names it with, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = saveValues)]
    pub fn save_values(&self) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::save_values(&vm.save_values()))
    }

    /// Writes each of `changes`, save values in wire form, and gives those that were not applied in wire form.
    ///
    /// # Errors
    ///
    /// Throws when `changes` are not in wire form, and when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = applySaveValues)]
    pub fn apply_save_values(&self, changes: &[u8]) -> Result<Vec<u8>, JsValue> {
        let changes = input::save_values(changes).map_err(JsError::from)?;
        self.call(|vm| result::skipped(&vm.apply_save_values(&changes)))
    }

    /// Takes what the newest beat of the text `save` holds by value, and gives in wire form that it did, or why it did not.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = loadSaveValues)]
    pub fn load_save_values(&self, save: &str) -> Result<Vec<u8>, JsValue> {
        let save = Save::parse(save);
        self.call(|vm| {
            let loaded = save.and_then(|save| vm.load_save_values(&save));
            result::checked_save(&loaded.map_err(SaveFailure::from))
        })
    }

    /// The `form:` key of the count that the `place:` key `key` names, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = savedKey)]
    pub fn saved_key(&self, key: &str) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::saved_key(vm.saved_key(key).as_deref()))
    }

    /// The `place:` key of the count that the `form:` key `key` names, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = placeSavedKey)]
    pub fn place_saved_key(&self, key: &str) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::saved_key(vm.place_saved_key(key).as_deref()))
    }

    /// Names, in wire form, the definition that the table belongs to which the names `path` lead to, a global's and then those of fields.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = defineOf)]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen hands a list of strings over by value alone"
    )]
    pub fn define_of(&self, path: Vec<String>) -> Result<Vec<u8>, JsValue> {
        let path: Vec<&str> = path.iter().map(String::as_str).collect();
        self.call(|vm| {
            let (global, fields) = path.split_first().ok_or(DefineError::UnknownGlobal)?;
            vm.define_of(global, fields)
        })
        .map(|define| result::define_name(&define))
    }

    /// Names, in wire form, the definition that the table belongs to whose id has the number `table`.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = defineOfTable)]
    pub fn define_of_table(&self, table: f64) -> Result<Vec<u8>, JsValue> {
        let table = input::table(table).ok_or(DefineError::StaleTable);
        self.call(|vm| result::define_name(&table.and_then(|table| vm.define_of_table(table))))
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
        self.call(|vm| result::run(&vm.run(&options.options())))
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

    /// Begins or stops keeping the changed set and recording what tracked calls read.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = trackChanges)]
    pub fn track_changes(&self, on: bool) -> Result<(), JsValue> {
        let tracking = if on { Tracking::On } else { Tracking::Off };
        self.call(|vm| vm.track_changes(tracking))
    }

    /// Runs the function `name` to its return with `arguments`, in wire form, as a tracked call, and gives what it returned and read in wire form. The story goes on where it stood after an error of a call that is `trapped`.
    ///
    /// # Errors
    ///
    /// Throws when `arguments` are not in wire form, when a host function calls it from inside another call of this VM, and throws what a host function threw during the call, once the call has returned.
    #[wasm_bindgen(js_name = callTracked)]
    pub fn call_tracked(
        &self,
        name: &str,
        arguments: &[u8],
        trapped: bool,
    ) -> Result<Vec<u8>, JsValue> {
        let arguments = input::arguments(arguments).map_err(JsError::from)?;
        let on_error = if trapped {
            OnError::Trapped
        } else {
            OnError::Stops
        };
        self.call(|vm| result::tracked_call(&vm.call_tracked(name, &arguments, on_error)))
    }

    /// Writes `value`, a list of one argument in wire form, as text, and gives the text with what writing it read in wire form.
    ///
    /// # Errors
    ///
    /// Throws when `value` is not one argument in wire form, when a host function calls it from inside another call of this VM, and throws what a host function threw while a `__tostring` ran, once it has returned.
    #[wasm_bindgen(js_name = textTracked)]
    pub fn text_tracked(&self, value: &[u8]) -> Result<Vec<u8>, JsValue> {
        let value = input::arguments(value).map_err(JsError::from)?;
        let [value] = &value[..] else {
            return Err(JsError::from(InputError).into());
        };
        self.call(|vm| result::tracked_text(&vm.text_tracked(value)))
    }

    /// Empties the changed set, and gives it in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = takeChanges)]
    pub fn take_changes(&self) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::changes(&vm.take_changes()))
    }

    /// Puts `changes`, in wire form, back in the changed set.
    ///
    /// # Errors
    ///
    /// Throws when `changes` are not in wire form, and when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = restoreChanges)]
    pub fn restore_changes(&self, changes: &[u8]) -> Result<(), JsValue> {
        let changes = input::changes(changes).map_err(JsError::from)?;
        self.call(|vm| vm.restore_changes(&changes))
    }

    /// Assigns `value`, a list of one value in wire form, to the global `name`, and gives whether it was assigned in wire form.
    ///
    /// # Errors
    ///
    /// Throws when `value` is not one value in wire form, and when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = setGlobal)]
    pub fn set_global(&self, name: &str, value: &[u8]) -> Result<Vec<u8>, JsValue> {
        let value = input::values(value).map_err(JsError::from)?;
        let [value] = &value[..] else {
            return Err(JsError::from(InputError).into());
        };
        self.call(|vm| result::assigned_global(vm.set_global(name, value)))
    }

    /// Writes `entry`, a key and a value in wire form, to the table whose id has the number `table`, and gives whether it was written in wire form.
    ///
    /// # Errors
    ///
    /// Throws when `entry` is not in wire form, and when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = setEntry)]
    pub fn set_entry(&self, table: f64, entry: &[u8]) -> Result<Vec<u8>, JsValue> {
        let (key, value) = input::entry(entry).map_err(JsError::from)?;
        self.call(|vm| {
            let table = input::table(table).ok_or(SetEntryError::StaleTable);
            result::written_entry(table.and_then(|table| vm.set_entry(table, &key, &value)))
        })
    }

    /// Captures the story as it stands, `whole` or as what changed since the snapshot before it, and gives the number of the snapshot's id.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn capture(&self, whole: bool) -> Result<f64, JsValue> {
        self.call(|vm| vm.capture(kind(whole)).to_bits() as f64)
    }

    /// Captures the beat the story is in, as `capture` captures the story.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = captureBeat)]
    pub fn capture_beat(&self, whole: bool) -> Result<f64, JsValue> {
        self.call(|vm| vm.capture_beat(kind(whole)).to_bits() as f64)
    }

    /// Whether `restore` would take the story back to `snapshot` now.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = canRestore)]
    pub fn can_restore(&self, snapshot: f64, exact: bool) -> Result<bool, JsValue> {
        let snapshot = input::snapshot(snapshot);
        self.call(|vm| snapshot.is_some_and(|snapshot| vm.can_restore(snapshot, placement(exact))))
    }

    /// Takes the story back to `snapshot`, only where the program holds every position as it was captured where the placement is `exact`, and gives in wire form that it did, or why it did not.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn restore(&self, snapshot: f64, exact: bool) -> Result<Vec<u8>, JsValue> {
        let snapshot = input::snapshot(snapshot).ok_or(RestoreError::StaleSnapshot);
        self.call(|vm| result::restored(&snapshot.and_then(|id| vm.restore(id, placement(exact)))))
    }

    /// Loads `snapshot` as a save of it would be loaded, and gives in wire form that it did, or why it did not.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = loadSnapshot)]
    pub fn load_snapshot(&self, snapshot: f64) -> Result<Vec<u8>, JsValue> {
        let snapshot = input::snapshot(snapshot).ok_or(LoadSnapshotError::StaleSnapshot);
        self.call(|vm| result::loaded_snapshot(snapshot.and_then(|id| vm.load_snapshot(id))))
    }

    /// Ends the caller's hold on `snapshot`. An id that names nothing is left alone.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = releaseSnapshot)]
    pub fn release_snapshot(&self, snapshot: f64) -> Result<(), JsValue> {
        let snapshot = input::snapshot(snapshot);
        self.call(|vm| {
            if let Some(snapshot) = snapshot {
                vm.release_snapshot(snapshot);
            }
        })
    }

    /// The snapshots that `snapshot` cannot do without, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = snapshotNeeds)]
    pub fn snapshot_needs(&self, snapshot: f64) -> Result<Vec<u8>, JsValue> {
        let snapshot = input::snapshot(snapshot);
        self.call(|vm| {
            let needs = snapshot.and_then(|snapshot| vm.snapshot_needs(snapshot));
            result::needs(needs.as_deref())
        })
    }

    /// An estimate, in bytes, of what `snapshots` hold together, or `undefined` where the id of one names nothing.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = snapshotsSize)]
    pub fn snapshots_size(&self, snapshots: &[f64]) -> Result<Option<f64>, JsValue> {
        let snapshots = snapshots.iter().map(|number| input::snapshot(*number));
        let snapshots: Option<Vec<SnapshotId>> = snapshots.collect();
        self.call(|vm| {
            let size = snapshots.and_then(|snapshots| vm.snapshots_size(&snapshots));
            size.map(|size| size as f64)
        })
    }

    /// The beat history, the oldest record first, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn history(&self) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::history(&vm.history()))
    }

    /// Writes a save of the story with `game_version` as the game's own version, and gives in wire form the save's text, or why there is none.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = toSave)]
    pub fn to_save(&self, game_version: &str) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::saved(&vm.to_save(game_version)))
    }

    /// Writes a save of the beat that `snapshot` holds, with as much of the beat history as `history` names, and gives in wire form the save's text, or why there is none.
    ///
    /// # Errors
    ///
    /// Throws when `history` names none, and when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = toSaveAt)]
    pub fn to_save_at(
        &self,
        snapshot: f64,
        game_version: &str,
        history: u8,
    ) -> Result<Vec<u8>, JsValue> {
        let snapshot = input::snapshot(snapshot).ok_or(SaveAtError::StaleSnapshot);
        let history = input::save_history(history).map_err(JsError::from)?;
        self.call(|vm| {
            let saved = snapshot.and_then(|id| vm.to_save_at(id, game_version, history));
            result::saved_at(&saved)
        })
    }

    /// Whether `toSaveAt` would write a save of `snapshot` now.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = canSaveAt)]
    pub fn can_save_at(&self, snapshot: f64) -> Result<bool, JsValue> {
        let snapshot = input::snapshot(snapshot);
        self.call(|vm| snapshot.is_some_and(|snapshot| vm.can_save_at(snapshot)))
    }

    /// What the text `save` says of itself, in wire form, or why it is no save this VM reads.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = parseSave)]
    pub fn parse_save(&self, save: &str) -> Result<Vec<u8>, JsValue> {
        self.call(|_| {
            let save = Save::parse(save).map_err(SaveFailure::from);
            result::parsed_save(save.as_ref().map(Save::header))
        })
    }

    /// Whether `loadSave` would load the text `save`, in wire form, or why it would not.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = checkSave)]
    pub fn check_save(&self, save: &str) -> Result<Vec<u8>, JsValue> {
        let save = Save::parse(save).map_err(SaveFailure::from);
        self.call(|vm| {
            let checked = save.and_then(|save| Ok(vm.check_save(&save)?));
            result::checked_save(&checked)
        })
    }

    /// Replaces the story with the newest beat of the text `save` that stands in the program as it did, or with the newest that the program has a place for where none does, and gives in wire form what was loaded, or why nothing was.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM, and throws what a host function threw while the story ran to a menu to take its choice again, once the save is loaded.
    #[wasm_bindgen(js_name = loadSave)]
    pub fn load_save(&self, save: &str) -> Result<Vec<u8>, JsValue> {
        let save = Save::parse(save).map_err(SaveFailure::from);
        self.call(|vm| {
            let loaded = save.and_then(|save| Ok(vm.load_save(&save)?));
            result::loaded_save(&loaded)
        })
    }

    /// The saved form of the instruction at `address`, or `undefined` where the program has none there.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = savedInstruction)]
    pub fn saved_instruction(&self, address: f64) -> Result<Option<String>, JsValue> {
        self.call(|vm| vm.saved_instruction(address_of(address)?))
    }

    /// The address of the instruction that `saved` names in the program, or `undefined` where the program has it no longer.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = placeSavedInstruction)]
    pub fn place_saved_instruction(&self, saved: &str) -> Result<Option<f64>, JsValue> {
        self.call(|vm| vm.place_saved_instruction(saved).map(number_of))
    }

    /// Those of `addresses` that name an instruction of the program, in their order.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = placedInstructions)]
    pub fn placed_instructions(&self, addresses: &[f64]) -> Result<Vec<f64>, JsValue> {
        let addresses = addresses.iter().filter_map(|address| address_of(*address));
        let addresses: Vec<Address> = addresses.collect();
        self.call(|vm| {
            let placed = vm.placed_instructions(&addresses).into_iter();
            placed.map(number_of).collect()
        })
    }

    /// The saved form of the statement that the instruction at `address` is in, or `undefined` where the program has no such statement.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = savedStatement)]
    pub fn saved_statement(&self, address: f64) -> Result<Option<String>, JsValue> {
        self.call(|vm| vm.saved_statement(address_of(address)?))
    }

    /// The address of the statement that `saved` names in the program, or `undefined` where the program has no place for it.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = placeSavedStatement)]
    pub fn place_saved_statement(&self, saved: &str) -> Result<Option<f64>, JsValue> {
        self.call(|vm| vm.place_saved_statement(saved).map(number_of))
    }

    /// What the global `name` holds, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn global(&self, name: &str) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::global(&vm.global(name)))
    }

    /// Gives the story `verdicts`, in wire form, to decide by, in the place of any it was given before.
    ///
    /// # Errors
    ///
    /// Throws when `verdicts` are not in wire form, and when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = setDecisions)]
    pub fn set_decisions(&self, verdicts: &[u8]) -> Result<(), JsValue> {
        let verdicts = input::verdicts(verdicts).map_err(JsError::from)?;
        self.call(|vm| vm.set_decisions(&verdicts))
    }

    /// Gives the story `verdicts`, in wire form, to decide by after those that wait.
    ///
    /// # Errors
    ///
    /// Throws when `verdicts` are not in wire form, and when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = extendDecisions)]
    pub fn extend_decisions(&self, verdicts: &[u8]) -> Result<(), JsValue> {
        let verdicts = input::verdicts(verdicts).map_err(JsError::from)?;
        self.call(|vm| vm.extend_decisions(&verdicts))
    }

    /// How many verdicts the story took, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = decisionCursors)]
    pub fn decision_cursors(&self) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::cursors(&vm.decision_cursors()))
    }

    /// A digest of the story that `snapshot` holds, or `undefined` for a snapshot that was let go.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = snapshotDigest)]
    pub fn snapshot_digest(&self, snapshot: f64) -> Result<Option<u64>, JsValue> {
        let snapshot = input::snapshot(snapshot);
        self.call(|vm| snapshot.and_then(|snapshot| vm.snapshot_digest(snapshot)))
    }

    /// Begins to track what the story writes, or stops where it is not `on`.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = trackWrites)]
    pub fn track_writes(&self, on: bool) -> Result<(), JsValue> {
        self.call(|vm| vm.track_writes(if on { Tracking::On } else { Tracking::Off }))
    }

    /// What the story wrote since writes began to be tracked or this was last called, in wire form.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    #[wasm_bindgen(js_name = takeWriteSummary)]
    pub fn take_write_summary(&self) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::write_summary(&vm.take_write_summary()))
    }

    /// The globals that were assigned, in wire form, where a table and a function are their ids.
    ///
    /// # Errors
    ///
    /// Throws when a host function calls it from inside another call of this VM.
    pub fn globals(&self) -> Result<Vec<u8>, JsValue> {
        self.call(|vm| result::variables(&vm.variables(VariableScope::Globals)))
    }
}

/// The kind of a snapshot that is to be `whole`, or not.
const fn kind(whole: bool) -> SnapshotKind {
    if whole {
        SnapshotKind::Keyframe
    } else {
        SnapshotKind::Delta
    }
}

/// The placement that is `exact`, or not.
const fn placement(exact: bool) -> Placement {
    if exact {
        Placement::Exact
    } else {
        Placement::Translated
    }
}

/// What [`create_vm`] made of a program.
#[wasm_bindgen]
pub struct Made {
    vm: Option<WasmVm>,
    answer: Vec<u8>,
}

impl Made {
    /// The answer that `vm` was made with `options`, whose declarations raised `declared`, or else what a function of its host threw while they ran.
    fn of(
        mut vm: Vm<CatchingHost>,
        options: VmOptions,
        declared: &Declared,
    ) -> Result<Self, JsValue> {
        if let Some(thrown) = vm.host_mut().take_thrown() {
            return Err(thrown);
        }
        let vm = RefCell::new(vm);
        Ok(Self {
            vm: Some(WasmVm { vm, options }),
            answer: result::made(Ok(declared)),
        })
    }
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
        Ok((vm, declared)) => Made::of(vm, options, &declared),
        Err(failure) => Ok(Made {
            vm: None,
            answer: result::made(Err(&failure)),
        }),
    }
}
