//! Performing the steps of a debugger: watches, threads, frames and variables, and what a run says of the instructions it executed.
//!
//! [`perform`] writes what each such operation returned as the record `corpus/README.md` gives it. A step names a thread by its place among those that the latest `threads` step listed, since a thread's number belongs to one VM, and [`Names`](crate::names::Names) keeps them.

use serde_json::{Value, json};
use spark_program::Address;
use spark_vm::{Break, CallFrame, CallKind, RunResult, SetVariableError, VariableScope, Vm, Watch};

use crate::case::Positions;
use crate::host::CorpusHost;
use crate::names::Names;
use crate::play::literal;
use crate::record::{self, Unplaced, optional_position, position};

/// Performs a step that names the operation `op` and writes its record, or gives `None` for any other step and for one with an argument this runner does not read.
pub(crate) fn perform(
    positions: &Positions,
    vm: &mut Vm<CorpusHost>,
    names: &mut Names,
    op: &str,
    step: &Value,
) -> Option<Result<Value, Unplaced>> {
    Some(match op {
        "setWatches" => {
            let watches = step.get("watches")?.as_array()?.iter();
            vm.set_watches(watches.map(watch).collect::<Option<_>>()?);
            Ok(json!({ "op": op }))
        }
        "threads" => {
            let threads = vm.threads();
            names.threads = threads.iter().map(|thread| thread.id).collect();
            let threads = threads.iter();
            let threads = threads.map(|thread| json!({ "current": thread.current }));
            Ok(json!({ "op": op, "threads": threads.collect::<Vec<_>>() }))
        }
        "frames" => {
            let thread = thread_at(names, step.get("thread")?)?;
            let frames = thread.and_then(|thread| vm.frames(thread));
            let frames = frames.map(|frames| {
                let frames = frames.iter().map(|frame| frame_fields(frame, positions));
                frames.collect::<Result<Vec<_>, _>>()
            });
            let frames = frames.transpose();
            frames.map(|frames| json!({ "op": op, "frames": frames }))
        }
        "variables" => {
            let scope = scope(names, step)?;
            let mut namer = names.refs.namer(step.get("as")?.as_str()?);
            let variables = scope.and_then(|scope| vm.variables(scope));
            let variables = variables.map(|variables| {
                let variables = variables.iter().map(|variable| {
                    json!({
                        "name": String::from_utf8_lossy(&variable.name),
                        "value": record::reference(&variable.value, &mut namer),
                    })
                });
                variables.collect::<Vec<_>>()
            });
            Ok(json!({ "op": op, "variables": variables }))
        }
        "setVariable" => {
            let name = step.get("name")?.as_str()?;
            let value = literal(step.get("value")?)?;
            let scope = scope(names, step)?.ok_or(SetVariableError::NoSuchFrame);
            let set = scope.and_then(|scope| vm.set_variable(scope, name, &value));
            let set = set.map_err(|error| match error {
                SetVariableError::NoSuchFrame => "noSuchFrame",
                SetVariableError::UnknownVariable => "unknownVariable",
                SetVariableError::Constant => "constant",
                SetVariableError::BoundElsewhere => "boundElsewhere",
            });
            Ok(record::done(op, set))
        }
        _ => return None,
    })
}

/// The instructions that a `run` step asks to stop after, or `None` where it names a position that no instruction has.
pub(crate) fn breakpoints(step: &Value, positions: &Positions) -> Option<Vec<Address>> {
    let Some(named) = step.pointer("/options/breakpoints") else {
        return Some(Vec::new());
    };
    let named = named.as_array()?.iter();
    let named = named.map(|position| positions.address_at(position.as_str()?));
    named.collect()
}

/// `record`, the record of the `run` step `step`, with what the run says of its instructions, as far as the step asked for it.
pub(crate) fn observed(
    mut record: Value,
    ran: &RunResult,
    step: &Value,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let option = |name: &str| step.get("options").and_then(|options| options.get(name));
    let Some(fields) = record.as_object_mut() else {
        return Ok(record);
    };
    let checks = option("watches").and_then(Value::as_str) == Some("check");
    if checks || option("breakpoints").is_some() {
        let breaks = ran.breaks.iter().map(|hit| {
            Ok(match hit {
                Break::Address(address) => {
                    json!({ "kind": "address", "address": position(*address, positions)? })
                }
                Break::Write { watch } => json!({ "kind": "write", "watch": watch }),
            })
        });
        let breaks = breaks.collect::<Result<Vec<_>, _>>()?;
        fields.insert("breaks".to_owned(), Value::Array(breaks));
    }
    if option("recordExecuted").and_then(Value::as_bool) == Some(true) {
        let executed = ran.executed.iter();
        let executed = executed.map(|address| position(*address, positions));
        let executed = executed.collect::<Result<Vec<_>, _>>()?;
        fields.insert("executed".to_owned(), Value::Array(executed));
        let starts = &ran.instruction_starts;
        let starts = json!({ "executed": starts.executed, "diagnostics": starts.diagnostics });
        fields.insert("instructionStarts".to_owned(), starts);
    }
    Ok(record)
}

/// The watch that a step writes as JSON.
fn watch(json: &Value) -> Option<Watch> {
    let scope = json.get("scope")?;
    Some(Watch {
        scope: if scope.is_null() {
            None
        } else {
            Some(scope.as_str()?.to_owned())
        },
        name: json.get("name")?.as_str()?.to_owned(),
    })
}

/// The number of the thread that a step names by its place, which is none for a place past those that were listed.
fn thread_at(names: &Names, place: &Value) -> Option<Option<u32>> {
    let place = usize::try_from(place.as_u64()?).ok()?;
    Some(names.threads.get(place).copied())
}

/// The scope that a step names, which is none for a frame of a thread that was not listed.
fn scope(names: &Names, step: &Value) -> Option<Option<VariableScope>> {
    let scope = step.get("scope")?;
    Some(match scope.get("kind")?.as_str()? {
        "globals" => Some(VariableScope::Globals),
        "frame" => {
            let frame = usize::try_from(scope.get("frame")?.as_u64()?).ok()?;
            let thread = thread_at(names, scope.get("thread")?)?;
            thread.map(|thread| VariableScope::Frame { thread, frame })
        }
        _ => return None,
    })
}

fn frame_fields(frame: &CallFrame, positions: &Positions) -> Result<Value, Unplaced> {
    let kind = match frame.kind {
        CallKind::Function => "function",
        CallKind::Tunnel => "tunnel",
        CallKind::Call => "call",
    };
    Ok(json!({
        "kind": kind,
        "name": frame.name,
        "scope": frame.scope,
        "address": optional_position(frame.address, positions)?,
    }))
}
