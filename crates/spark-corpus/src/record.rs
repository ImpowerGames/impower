//! Writing what an operation returned as the record `corpus/README.md` gives it.
//!
//! A record holds what the operation returned by the names the VM's surface gives, with an address written as its position in the source and a value written as JSON. Each function here writes one result, and fails with [`Unplaced`] when the program's positions file has no position for an address the VM returned.

use serde_json::{Map, Value, json};
use spark_program::Address;
use spark_vm::refs::{Scalar, ValueRef};
use spark_vm::{
    Beat, BeatRecord, CallError, Called, ChooseError, ChosenAgain, ConditionTaken, DecisionCursors,
    DeclarationDiagnostic, Declarations, Declared, Diagnostic, Ending, GlobalError, LoadError,
    LoadSnapshotError, Loaded, Menu, RestoreError, RunOptions, RunResult, SaveAtError,
    SaveReadError, Severity, Standing, StartError, Started, Status, Stop, StoryPart, SurfaceValue,
    WriteSaveError,
};

use crate::case::Positions;
use crate::host::LoggedLine;
use crate::names::{BEFORE_ANYTHING, RefNamer};

/// An address the VM returned that the program's positions file gives no position.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Unplaced(pub(crate) Address);

/// The record of a `createVm` step that made a VM.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn made(op: &str, made: &Declared, positions: &Positions) -> Result<Value, Unplaced> {
    Ok(json!({ "op": op, "ok": true, "diagnostics": declared(made, positions)? }))
}

/// What the declarations raised, as a record lists it.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn declared(declared: &Declared, positions: &Positions) -> Result<Value, Unplaced> {
    let diagnostics = declared.diagnostics.iter();
    let diagnostics = diagnostics.map(|raised| declaration_diagnostic(raised, positions));
    Ok(Value::Array(diagnostics.collect::<Result<_, _>>()?))
}

/// The record of a `setProgram` step that replaced the program.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn program_set(
    (declarations, declared): &(Declarations, Declared),
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let diagnostics = declared
        .diagnostics
        .iter()
        .map(|diagnostic| declaration_diagnostic(diagnostic, positions));
    Ok(json!({
        "op": "setProgram",
        "ok": true,
        "declarations": match declarations {
            Declarations::Carried => "carried",
            Declarations::Rerun => "rerun",
        },
        "diagnostics": diagnostics.collect::<Result<Vec<_>, _>>()?,
    }))
}

/// The record of a `reset` step.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn reset(anew: &Declared, positions: &Positions) -> Result<Value, Unplaced> {
    Ok(json!({ "op": "reset", "diagnostics": declared(anew, positions)? }))
}

/// The record of a `start` step, without what a preset adds to it.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn started(started: &Result<Started, StartError>) -> Result<Value, Unplaced> {
    let failure = match started {
        Ok(_) => return Ok(json!({ "op": "start", "ok": true })),
        Err(StartError::UnknownFlow { name }) => json!({ "kind": "unknownFlow", "name": name }),
        Err(StartError::UnknownAddress { address }) => return Err(Unplaced(*address)),
    };
    Ok(json!({ "op": "start", "ok": false, "failure": failure }))
}

/// The record of a `choose` step.
#[must_use]
pub(crate) fn chose(chose: Result<(), ChooseError>) -> Value {
    let failed = |failure: Value| json!({ "op": "choose", "ok": false, "failure": failure });
    match chose {
        Ok(()) => json!({ "op": "choose", "ok": true }),
        Err(ChooseError::NoMenu) => failed(json!({ "kind": "noMenu" })),
        Err(ChooseError::NoSuchChoice { choices }) => {
            failed(json!({ "kind": "noSuchChoice", "choices": choices }))
        }
    }
}

/// The record of a `restore` step.
#[must_use]
pub(crate) fn restored(restored: &Result<(), RestoreError>) -> Value {
    let failure = match restored {
        Ok(()) => return json!({ "op": "restore", "ok": true }),
        Err(RestoreError::StaleSnapshot) => json!({ "kind": "staleSnapshot" }),
        Err(RestoreError::Unplaced { flow }) => json!({ "kind": "unplaced", "flow": flow }),
    };
    json!({ "op": "restore", "ok": false, "failure": failure })
}

/// The record of a `loadSnapshot` step.
#[must_use]
pub(crate) fn loaded_snapshot(loaded: Result<(), LoadSnapshotError>) -> Value {
    let kind = match loaded {
        Ok(()) => return json!({ "op": "loadSnapshot", "ok": true }),
        Err(LoadSnapshotError::StaleSnapshot) => "staleSnapshot",
        Err(LoadSnapshotError::Unloadable) => "unloadable",
    };
    json!({ "op": "loadSnapshot", "ok": false, "failure": { "kind": kind } })
}

/// The record of a `toSave` step.
#[must_use]
pub(crate) fn saved(saved: Result<(), WriteSaveError>) -> Value {
    let kind = match saved {
        Ok(()) => return json!({ "op": "toSave", "ok": true }),
        Err(WriteSaveError::NoBeatStart) => "noBeatStart",
        Err(WriteSaveError::NoMemory) => "outOfMemory",
    };
    json!({ "op": "toSave", "ok": false, "failure": { "kind": kind } })
}

/// The record of a `toSaveAt` step.
#[must_use]
pub(crate) fn saved_at(saved: Result<(), SaveAtError>) -> Value {
    let kind = match saved {
        Ok(()) => return json!({ "op": "toSaveAt", "ok": true }),
        Err(SaveAtError::StaleSnapshot) => "staleSnapshot",
        Err(SaveAtError::Unrestorable) => "unrestorable",
        Err(SaveAtError::NoMemory) => "outOfMemory",
    };
    json!({ "op": "toSaveAt", "ok": false, "failure": { "kind": kind } })
}

/// The record of a step of the operation `op` that loads a save, whose text is no save this VM reads.
#[must_use]
pub(crate) fn refused_save(op: &str, error: &SaveReadError) -> Value {
    let message = error.to_string();
    let failure = match error {
        SaveReadError::Unreadable { .. } => json!({ "kind": "unreadable", "message": message }),
        SaveReadError::NewerFormat { format } => {
            json!({ "kind": "newerFormat", "format": format, "message": message })
        }
    };
    json!({ "op": op, "ok": false, "failure": failure })
}

/// The record of a `loadSave` step.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn loaded_save(
    loaded: &Result<Loaded, LoadError>,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let loaded = match loaded {
        Ok(loaded) => loaded,
        Err(error) => {
            let message = error.to_string();
            let failure = match error {
                LoadError::Unreadable { .. } => {
                    json!({ "kind": "unreadable", "message": message })
                }
                LoadError::Unplaced { flow } => {
                    json!({ "kind": "unplaced", "flow": flow, "message": message })
                }
            };
            return Ok(json!({ "op": "loadSave", "ok": false, "failure": failure }));
        }
    };
    let report = &loaded.report;
    let chose = loaded.chose.as_ref().map(|taken| {
        let mut chose = menu_fields("chose", &taken.menu, positions)?;
        chose.remove("kind");
        chose.insert("index".to_owned(), json!(taken.index));
        Ok(Value::Object(chose))
    });
    let diagnostics = loaded.diagnostics.iter();
    let diagnostics =
        diagnostics.map(|raised| Ok(Value::Object(diagnostic_fields(raised, positions)?)));
    Ok(json!({
        "op": "loadSave",
        "ok": true,
        "report": {
            "beat": report.beat,
            "beats": report.beats,
            "exact": report.exact,
            "warnings": report.warnings,
            "chosen": report.chosen.map(|chosen| match chosen {
                ChosenAgain::Taken => "taken",
                ChosenAgain::Unplaced => "unplaced",
            }),
        },
        "chose": chose.transpose()?,
        "diagnostics": diagnostics.collect::<Result<Vec<_>, _>>()?,
    }))
}

/// One record of a `history` step, whose snapshot the case names `name`.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn beat_record(
    beat: &BeatRecord,
    name: &str,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let decisions = beat.decisions.iter();
    let decisions = decisions.map(|address| position(*address, positions));
    Ok(json!({
        "snapshot": name,
        "waited": beat.waited,
        "rewindFloor": beat.rewind_floor,
        "decisionsFixed": beat.decisions_fixed,
        "decisions": decisions.collect::<Result<Vec<_>, _>>()?,
    }))
}

/// The record of a `stack` step.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn stacked(stack: &[Address], positions: &Positions) -> Result<Value, Unplaced> {
    let stack = stack.iter().map(|address| position(*address, positions));
    Ok(json!({ "op": "stack", "stack": stack.collect::<Result<Vec<_>, _>>()? }))
}

/// The record of a `standing` step.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn stood(standing: &Standing, positions: &Positions) -> Result<Value, Unplaced> {
    let mut record = standing_fields(standing, positions)?;
    record.insert("op".to_owned(), json!("standing"));
    Ok(Value::Object(record))
}

/// The record of a `run` step that set `options`. It holds the addresses of the run's beat where the step asked for them.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn ran(
    run: &RunResult,
    options: &RunOptions<'_>,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let diagnostics = run
        .diagnostics
        .iter()
        .map(|diagnostic| diagnostic_fields(diagnostic, positions).map(Value::Object));
    let conditions = run
        .conditions
        .iter()
        .map(|condition| condition_taken(condition, positions));
    let mut record = json!({
        "op": "run",
        "stop": stop(&run.stop, positions)?,
        "standing": standing_fields(&run.standing, positions)?,
        "diagnostics": diagnostics.collect::<Result<Vec<_>, _>>()?,
        "conditions": conditions.collect::<Result<Vec<_>, _>>()?,
        "draws": run.draws,
        "ambientReads": run.ambient_reads,
    });
    if options.record_beat_addresses
        && let Some(fields) = record.as_object_mut()
    {
        let addresses = run.beat_addresses.iter();
        let addresses = addresses.map(|address| position(*address, positions));
        let addresses = addresses.collect::<Result<Vec<_>, _>>()?;
        fields.insert("beatAddresses".to_owned(), Value::Array(addresses));
    }
    Ok(record)
}

/// The record of a step of the operation `op` that answers only whether it was done, and otherwise with the kind of its failure.
#[must_use]
pub(crate) fn done(op: &str, done: Result<(), &str>) -> Value {
    match done {
        Ok(()) => json!({ "op": op, "ok": true }),
        Err(kind) => json!({ "op": op, "ok": false, "failure": { "kind": kind } }),
    }
}

/// The fields that the record of every call holds, whether or not it returned.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn call_fields(
    diagnostics: &[Diagnostic],
    conditions: &[ConditionTaken],
    [draws, ambient_reads]: [u32; 2],
    positions: &Positions,
) -> Result<Map<String, Value>, Unplaced> {
    let diagnostics = diagnostics
        .iter()
        .map(|diagnostic| diagnostic_fields(diagnostic, positions).map(Value::Object));
    let conditions = conditions
        .iter()
        .map(|condition| condition_taken(condition, positions));
    let mut fields = Map::new();
    fields.insert(
        "diagnostics".to_owned(),
        diagnostics.collect::<Result<_, _>>()?,
    );
    fields.insert(
        "conditions".to_owned(),
        conditions.collect::<Result<_, _>>()?,
    );
    fields.insert("draws".to_owned(), json!(draws));
    fields.insert("ambientReads".to_owned(), json!(ambient_reads));
    Ok(fields)
}

/// The record of a `call` step.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn called(
    called: &Result<Called, CallError>,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let failed = |failure: Value| json!({ "op": "call", "ok": false, "failure": failure });
    Ok(match called {
        Ok(called) => {
            let counts = [called.draws, called.ambient_reads];
            let mut fields =
                call_fields(&called.diagnostics, &called.conditions, counts, positions)?;
            fields.insert("op".to_owned(), json!("call"));
            fields.insert("ok".to_owned(), json!(true));
            fields.insert(
                "values".to_owned(),
                called.values.iter().map(value).collect(),
            );
            Value::Object(fields)
        }
        Err(CallError::UnknownFunction) => failed(json!({ "kind": "unknownFunction" })),
        Err(CallError::Paused) => failed(json!({ "kind": "paused" })),
        Err(CallError::Raised {
            diagnostics,
            conditions,
            draws,
            ambient_reads,
        }) => {
            let counts = [*draws, *ambient_reads];
            let mut fields = call_fields(diagnostics, conditions, counts, positions)?;
            fields.insert("kind".to_owned(), json!("raised"));
            failed(Value::Object(fields))
        }
    })
}

/// The record `record` of a step that ran the script, with the lines `lines` that the script printed while it did. A step that printed none has no `logged`.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn printing(
    mut record: Value,
    lines: &[LoggedLine],
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let lines = lines.iter().map(|line| {
        let address = optional_position(line.address, positions)?;
        Ok(json!({ "text": line.text, "address": address }))
    });
    let lines = lines.collect::<Result<Vec<_>, _>>()?;
    if !lines.is_empty()
        && let Some(fields) = record.as_object_mut()
    {
        fields.insert("logged".to_owned(), Value::Array(lines));
    }
    Ok(record)
}

/// The record of a `global` step.
#[must_use]
pub(crate) fn global(read: &Result<SurfaceValue, GlobalError>) -> Value {
    match read {
        Ok(read) => json!({ "op": "global", "ok": true, "value": value(read) }),
        Err(GlobalError::UnknownGlobal) => {
            json!({ "op": "global", "ok": false, "failure": { "kind": "unknownGlobal" } })
        }
    }
}

/// A value that crossed as a reference, where a table and a function are the names that `names` gives them.
pub(crate) fn reference(reference: &ValueRef, names: &mut RefNamer<'_>) -> Value {
    let scalar = |scalar: SurfaceValue| json!({ "kind": "value", "value": value(&scalar) });
    match reference {
        ValueRef::Scalar(Scalar::Nil) => scalar(SurfaceValue::Nil),
        ValueRef::Scalar(Scalar::Bool(boolean)) => scalar(SurfaceValue::Bool(*boolean)),
        ValueRef::Scalar(Scalar::Number(number)) => scalar(SurfaceValue::Number(*number)),
        ValueRef::Scalar(Scalar::String(string)) => scalar(SurfaceValue::String(string.clone())),
        ValueRef::Text(text) => json!({ "kind": "text", "text": parts(text) }),
        ValueRef::Table(table) => json!({ "kind": "table", "table": names.table(*table) }),
        ValueRef::Function(function) => {
            json!({ "kind": "function", "function": names.function(*function) })
        }
    }
}

/// The position of the instruction at `address`.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn position(address: Address, positions: &Positions) -> Result<Value, Unplaced> {
    positions
        .of(address)
        .map(Value::from)
        .ok_or(Unplaced(address))
}

/// The position of the instruction at `address`, or nothing where there is no address.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn optional_position(
    address: Option<Address>,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    address.map_or(Ok(Value::Null), |address| position(address, positions))
}

fn standing_fields(
    standing: &Standing,
    positions: &Positions,
) -> Result<Map<String, Value>, Unplaced> {
    let status = match standing.status {
        Status::Stopped => "stopped",
        Status::Ready => "ready",
        Status::Paused => "paused",
        Status::Choosing => "choosing",
    };
    let mut fields = Map::new();
    fields.insert("status".to_owned(), json!(status));
    fields.insert("untouched".to_owned(), json!(standing.untouched));
    fields.insert("at".to_owned(), optional_position(standing.at, positions)?);
    fields.insert(
        "previous".to_owned(),
        optional_position(standing.previous, positions)?,
    );
    fields.insert(
        "restsAfter".to_owned(),
        optional_position(standing.rests_after, positions)?,
    );
    fields.insert("callDepth".to_owned(), json!(standing.call_depth));
    Ok(fields)
}

fn stop(stop: &Stop, positions: &Positions) -> Result<Value, Unplaced> {
    Ok(match stop {
        Stop::Beat { beat: shown } => json!({ "kind": "beat", "beat": beat(shown) }),
        Stop::Choices { menu } => Value::Object(menu_fields("choices", menu, positions)?),
        Stop::Chose { menu, index } => {
            let mut fields = menu_fields("chose", menu, positions)?;
            fields.insert("index".to_owned(), json!(index));
            Value::Object(fields)
        }
        Stop::Ended {
            ending,
            last,
            address,
            tunnel_return,
        } => json!({
            "kind": "ended",
            "ending": ending.map(|ending| match ending {
                Ending::Fin => "fin",
                Ending::Out => "out",
                Ending::Error => "error",
            }),
            "last": last.as_ref().map(beat),
            "address": optional_position(*address, positions)?,
            "tunnelReturn": tunnel_return,
        }),
        Stop::StepLimit => json!({ "kind": "stepLimit" }),
        Stop::DepthLimit => json!({ "kind": "depthLimit" }),
        Stop::Breakpoint => json!({ "kind": "breakpoint" }),
        Stop::Decision {
            site,
            value,
            raised,
        } => {
            let raised = raised.iter().map(|address| position(*address, positions));
            json!({
                "kind": "decision",
                "site": position(*site, positions)?,
                "value": value,
                "raised": raised.collect::<Result<Vec<_>, _>>()?,
            })
        }
        Stop::Left { scene } => json!({ "kind": "left", "scene": scene }),
    })
}

/// The fields of a stop of the kind `kind` at `menu`.
fn menu_fields(
    kind: &str,
    menu: &Menu,
    positions: &Positions,
) -> Result<Map<String, Value>, Unplaced> {
    let choices = menu.choices.iter().enumerate().map(|(index, choice)| {
        Ok(json!({
            "index": index,
            "address": position(choice.address, positions)?,
            "parts": parts(&choice.parts),
            "tags": tags(&choice.tags),
        }))
    });
    let fields = [
        ("kind", json!(kind)),
        ("site", menu_site(menu.site, positions)?),
        ("caption", json!(menu.caption.as_ref().map(beat))),
        ("choices", choices.collect::<Result<Vec<_>, _>>()?.into()),
    ];
    let fields = fields.map(|(name, value)| (name.to_owned(), value));
    Ok(fields.into_iter().collect())
}

/// What a record writes for a menu's site.
fn menu_site(site: Option<Address>, positions: &Positions) -> Result<Value, Unplaced> {
    site.map_or_else(
        || Ok(json!(BEFORE_ANYTHING)),
        |site| position(site, positions),
    )
}

/// The record of a `decisionCursors` step.
///
/// # Errors
///
/// [`Unplaced`] for an address with no position.
pub(crate) fn cursors(cursors: &DecisionCursors, positions: &Positions) -> Result<Value, Unplaced> {
    let conditions = cursors.conditions.iter();
    let conditions = conditions.map(|cursor| Ok((position(cursor.site, positions)?, cursor.taken)));
    let choices = cursors.choices.iter();
    let choices = choices.map(|cursor| Ok((menu_site(cursor.site, positions)?, cursor.taken)));
    Ok(json!({
        "op": "decisionCursors",
        "taken": cursors.taken,
        "conditions": site_cursors(conditions.collect::<Result<_, _>>()?),
        "choices": site_cursors(choices.collect::<Result<_, _>>()?),
    }))
}

/// Cursors, each a site's position and how many verdicts were taken there, in the order a record lists them.
fn site_cursors(mut cursors: Vec<(Value, u32)>) -> Vec<Value> {
    let text = |site: &Value| site.as_str().unwrap_or_default().to_owned();
    cursors.sort_by_key(|(site, taken)| (text(site), *taken));
    let written = cursors.into_iter();
    let written = written.map(|(site, taken)| json!({ "site": site, "taken": taken }));
    written.collect()
}

fn beat(beat: &Beat) -> Value {
    json!({
        "parts": parts(&beat.parts),
        "tags": tags(&beat.tags),
        "display": beat.display.iter().map(value).collect::<Vec<_>>(),
    })
}

fn parts(parts: &[StoryPart]) -> Vec<Value> {
    let plain = parts.iter().map(StoryPart::plain);
    plain.map(|part| value(&part)).collect()
}

fn tags(tags: &[Box<[u8]>]) -> Vec<Value> {
    tags.iter().map(|tag| text(tag)).collect()
}

/// A value as the JSON of the same shape, where a map's key that begins with `$` is written with one more `$` before it, and a number JSON has no numeral for is the object `corpus/README.md` gives it.
pub(crate) fn value(value: &SurfaceValue) -> Value {
    match value {
        SurfaceValue::Nil => Value::Null,
        SurfaceValue::Bool(boolean) => Value::Bool(*boolean),
        SurfaceValue::Number(number) => {
            let special = if number.is_nan() {
                Some("nan")
            } else if number.is_infinite() {
                Some(if number.is_sign_negative() {
                    "-inf"
                } else {
                    "inf"
                })
            } else if *number == 0.0 && number.is_sign_negative() {
                Some("-0")
            } else {
                None
            };
            special.map_or_else(|| json!(number), |name| json!({ "$number": name }))
        }
        SurfaceValue::String(string) => text(string),
        SurfaceValue::List(values) => values.iter().map(self::value).collect(),
        SurfaceValue::Map(entries) => {
            let written = entries.iter().map(|(key, entry)| {
                let key = String::from_utf8_lossy(key);
                (
                    if key.starts_with('$') {
                        format!("${key}")
                    } else {
                        key.into_owned()
                    },
                    self::value(entry),
                )
            });
            Value::Object(written.collect())
        }
    }
}

fn text(bytes: &[u8]) -> Value {
    Value::from(String::from_utf8_lossy(bytes))
}

fn diagnostic_fields(
    diagnostic: &Diagnostic,
    positions: &Positions,
) -> Result<Map<String, Value>, Unplaced> {
    let severity = match diagnostic.severity {
        Severity::Error => "error",
        Severity::Warning => "warning",
    };
    let mut fields = Map::new();
    fields.insert("severity".to_owned(), json!(severity));
    fields.insert("message".to_owned(), json!(diagnostic.message));
    fields.insert(
        "address".to_owned(),
        optional_position(diagnostic.address, positions)?,
    );
    Ok(fields)
}

fn declaration_diagnostic(
    diagnostic: &DeclarationDiagnostic,
    positions: &Positions,
) -> Result<Value, Unplaced> {
    let mut fields = diagnostic_fields(&diagnostic.diagnostic, positions)?;
    fields.insert(
        "declaration".to_owned(),
        position(diagnostic.declaration, positions)?,
    );
    fields.insert("global".to_owned(), json!(diagnostic.global));
    Ok(Value::Object(fields))
}

fn condition_taken(condition: &ConditionTaken, positions: &Positions) -> Result<Value, Unplaced> {
    Ok(json!({ "site": position(condition.site, positions)?, "value": condition.value }))
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use spark_vm::SurfaceValue;

    use super::value;

    #[test]
    fn a_value_is_written_as_the_json_of_its_shape() {
        let map = SurfaceValue::Map(vec![
            (b"none"[..].into(), SurfaceValue::Nil),
            (b"$name"[..].into(), SurfaceValue::Bool(true)),
            (
                b"list"[..].into(),
                SurfaceValue::List(vec![
                    SurfaceValue::Number(1.5),
                    SurfaceValue::String(b"a"[..].into()),
                ]),
            ),
        ]);

        assert_eq!(
            value(&map),
            json!({ "none": null, "$$name": true, "list": [1.5, "a"] })
        );
    }

    #[test]
    fn a_number_json_has_no_numeral_for_is_written_as_its_name() {
        let numbers = [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -0.0, 0.0, -1.0];

        let written = numbers.map(|number| value(&SurfaceValue::Number(number)));

        assert_eq!(
            json!(written),
            json!([
                { "$number": "nan" },
                { "$number": "inf" },
                { "$number": "-inf" },
                { "$number": "-0" },
                0.0,
                -1.0
            ])
        );
    }
}
