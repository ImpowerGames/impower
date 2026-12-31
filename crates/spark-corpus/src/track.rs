//! Performing the steps of a caller that shows values: tracked calls, the changed set, and writes from outside the story.
//!
//! [`perform`] writes what each such operation returned as the record `corpus/README.md` gives it. A step names a table or a function by the name an earlier record gave it, and a changed set by the name of the step that took it, which [`ChangedSets`] keeps.

use alloc::collections::BTreeMap;

use serde_json::{Map, Value, json};
use spark_vm::refs::{Argument, SetEntryError};
use spark_vm::{
    ConditionTaken, Deps, Diagnostic, OnError, SetGlobalError, StoryPart, TrackedCall,
    TrackedCallError, TrackedText, TrackedTextError, Tracking, Vm,
};

use crate::case::Positions;
use crate::host::CorpusHost;
use crate::names::{Names, RefNames};
use crate::play::{entry_key, literal, surface_value};
use crate::record::{self, Unplaced};

/// The changed sets that a case took, by the names of the steps that took them.
#[derive(Debug, Default)]
pub(crate) struct ChangedSets {
    taken: BTreeMap<String, Deps>,
}

/// Performs a step that names the operation `op` and writes its record, or gives `None` for any other step and for one with an argument this runner does not read.
pub(crate) fn perform(
    positions: &Positions,
    vm: &mut Vm<CorpusHost>,
    names: &mut Names,
    op: &str,
    step: &Value,
) -> Option<Result<Value, Unplaced>> {
    let text = |field: &str| step.get(field).and_then(Value::as_str);
    Some(match op {
        "trackChanges" => {
            vm.track_changes(match text("tracking")? {
                "on" => Tracking::On,
                "off" => Tracking::Off,
                _ => return None,
            });
            Ok(json!({ "op": op }))
        }
        "callTracked" => {
            let arguments = step.get("args")?.as_array()?.iter();
            let arguments = arguments.map(|argument| argument_of(argument, &names.refs));
            let arguments: Vec<Argument> = arguments.collect::<Option<_>>()?;
            let on_error = if step.get("trapped").and_then(Value::as_bool) == Some(true) {
                OnError::Trapped
            } else {
                OnError::Stops
            };
            let (name, stem) = (text("name")?, text("as")?);
            vm.host_mut().take_logged();
            let called = vm.call_tracked(name, &arguments, on_error);
            let record = tracked_call(&called, stem, names, positions);
            printing(vm, record, positions)
        }
        "textTracked" => {
            let value = argument_of(step.get("value")?, &names.refs)?;
            vm.host_mut().take_logged();
            let written = vm.text_tracked(&value);
            let record = tracked_text(&written, names, positions);
            printing(vm, record, positions)
        }
        "takeChanges" => {
            let stem = text("as")?;
            let changes = vm.take_changes();
            if let Some(table) = text("table") {
                names.refs.name_only_new(&changes.tables, table)?;
            }
            let mut record = deps(&changes, names);
            record.insert("op".to_owned(), json!(op));
            names.changed.taken.insert(stem.to_owned(), changes);
            Ok(Value::Object(record))
        }
        "restoreChanges" => {
            vm.restore_changes(names.changed.taken.get(text("changes")?)?);
            Ok(json!({ "op": op }))
        }
        "setGlobal" => {
            let written = vm.set_global(text("name")?, &surface_value(step.get("value")?)?);
            let written = written.map_err(|error| match error {
                SetGlobalError::UnknownGlobal => "unknownGlobal",
                SetGlobalError::Constant => "constant",
            });
            Ok(record::done(op, written))
        }
        "setEntry" => {
            let table = names.refs.find_table(text("table")?)?;
            let key = entry_key(step.get("key")?)?;
            let written = vm.set_entry(table, &key, &literal(step.get("value")?)?);
            let written = match written {
                Ok(()) => Ok(()),
                Err(SetEntryError::StaleTable) => Err("staleTable"),
                Err(SetEntryError::Frozen) => Err("frozen"),
                Err(SetEntryError::NanKey) => Err("nanKey"),
                Err(SetEntryError::TooLarge | SetEntryError::OutOfMemory) => return None,
            };
            Ok(record::done(op, written))
        }
        _ => return None,
    })
}

/// The argument a step writes as JSON, or `None` for JSON that is none, or that names a table or a function no record named.
fn argument_of(json: &Value, names: &RefNames) -> Option<Argument> {
    let text = |field: &str| json.get(field).and_then(Value::as_str);
    Some(match text("kind")? {
        "value" => Argument::Value(surface_value(json.get("value")?)?),
        "text" => {
            let parts = json.get("text")?.as_array()?.iter();
            let parts = parts.map(|part| StoryPart::read(&surface_value(part)?));
            Argument::Text(parts.collect::<Option<_>>()?)
        }
        "table" => Argument::Table(names.find_table(text("table")?)?),
        "function" => Argument::Function(names.find_function(text("function")?)?),
        _ => return None,
    })
}

/// `record` with the lines that the script printed while the step ran.
fn printing(
    vm: &mut Vm<CorpusHost>,
    record: Result<Value, Unplaced>,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    record::printing(record?, &vm.host_mut().take_logged(), positions)
}

/// What a tracked operation did beside its answer, as the fields of its record.
fn did(
    reads: Map<String, Value>,
    (diagnostics, conditions): (&[Diagnostic], &[ConditionTaken]),
    [draws, ambient_reads]: [u32; 2],
    positions: &Positions,
) -> Result<Map<String, Value>, Unplaced> {
    let mut fields =
        record::call_fields(diagnostics, conditions, [draws, ambient_reads], positions)?;
    fields.insert("reads".to_owned(), Value::Object(reads));
    Ok(fields)
}

fn succeeded(op: &str, mut fields: Map<String, Value>) -> Value {
    fields.insert("op".to_owned(), json!(op));
    fields.insert("ok".to_owned(), json!(true));
    Value::Object(fields)
}

fn tracked_call(
    called: &Result<TrackedCall, TrackedCallError>,
    stem: &str,
    names: &mut Names,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let op = "callTracked";
    let failure = match called {
        Ok(called) => {
            let reads = deps(&called.reads, names);
            let raised = (&called.diagnostics[..], &called.conditions[..]);
            let mut fields = did(
                reads,
                raised,
                [called.draws, called.ambient_reads],
                positions,
            )?;
            let mut namer = names.refs.namer(stem);
            let values = called.values.iter();
            let values = values.map(|value| record::reference(value, &mut namer));
            fields.insert("values".to_owned(), values.collect());
            return Ok(succeeded(op, fields));
        }
        Err(TrackedCallError::UnknownFunction) => json!({ "kind": "unknownFunction" }),
        Err(TrackedCallError::Paused) => json!({ "kind": "paused" }),
        Err(TrackedCallError::StaleArgument { index }) => {
            json!({ "kind": "staleArgument", "index": index })
        }
        Err(TrackedCallError::Raised(raised)) => raised_fields(raised, names, positions)?,
    };
    Ok(json!({ "op": op, "ok": false, "failure": failure }))
}

fn tracked_text(
    written: &Result<TrackedText, TrackedTextError>,
    names: &Names,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let op = "textTracked";
    let failure = match written {
        Ok(written) => {
            let reads = deps(&written.reads, names);
            let raised = (&written.diagnostics[..], &written.conditions[..]);
            let mut fields = did(
                reads,
                raised,
                [written.draws, written.ambient_reads],
                positions,
            )?;
            let text = String::from_utf8_lossy(&written.text);
            fields.insert("text".to_owned(), json!(text));
            return Ok(succeeded(op, fields));
        }
        Err(TrackedTextError::Paused) => json!({ "kind": "paused" }),
        Err(TrackedTextError::StaleArgument) => json!({ "kind": "staleArgument", "index": 0 }),
        Err(TrackedTextError::Raised(raised)) => raised_fields(raised, names, positions)?,
    };
    Ok(json!({ "op": op, "ok": false, "failure": failure }))
}

fn raised_fields(
    raised: &spark_vm::TrackedError,
    names: &Names,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let reads = deps(&raised.reads, names);
    let said = (&raised.diagnostics[..], &raised.conditions[..]);
    let mut fields = did(reads, said, [raised.draws, raised.ambient_reads], positions)?;
    fields.insert("kind".to_owned(), json!("raised"));
    Ok(Value::Object(fields))
}

/// A set of globals and tables as a record writes it: the tables by the names that earlier records gave them, and a count of the others.
fn deps(deps: &Deps, names: &Names) -> Map<String, Value> {
    names.refs.set(&deps.globals, &deps.tables)
}
