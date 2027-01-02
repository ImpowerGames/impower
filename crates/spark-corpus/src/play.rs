//! Playing a case: performing its steps in order on one VM and comparing each record.
//!
//! [`play`] follows Running a case of `corpus/README.md`. It calls the operation each step names, writes what the operation returned as a record, and compares that record with the one the case expects. A case passes when every record matches, and otherwise fails with a [`Failure`] that says at which step and why. A step this runner cannot perform, or a program the VM does not accept, fails the case too: a case passes only by playing to its end.

use alloc::sync::Arc;
use core::fmt;

use serde_json::{Value, json};
use spark_program::{Program, SymbolKind};
use spark_vm::heap::Tracking;
use spark_vm::refs::EntryKey;
use spark_vm::{
    Beats, Decisions, History, Literal, LiteralEntry, LiteralTable, Placement, RunOptions, Save,
    SaveHistory, SnapshotId, SnapshotKind, StartPreset, StartTarget, SurfaceValue, TunnelAtBase,
    Verdict, Vm, VmOptions, WatchCheck,
};

use crate::case::{Case, CaseUpdate, Positions};
use crate::compare::{Difference, first_difference};
use crate::debug;
use crate::host::CorpusHost;
use crate::names::Names;
use crate::record::{self, Unplaced};
use crate::save_values::{self, Changes};
use crate::track;

/// Why a case did not pass.
#[derive(Clone, Debug, PartialEq)]
pub enum Failure {
    /// The VM made no story of the case's program, or took no update of it.
    Refused {
        /// Why, as the reader or the VM said it.
        reason: String,
    },
    /// A step names an operation, or an argument of one, that this runner does not perform.
    Unsupported {
        /// The number of the step, counted from 1.
        step: usize,
        /// What the step asks for.
        what: String,
    },
    /// The VM returned an address that the case's positions file gives no position.
    Unplaced {
        /// The number of the step, counted from 1.
        step: usize,
        /// The address, as its number.
        address: i64,
    },
    /// A record differs from the one the case expects.
    Differs {
        /// The number of the step, counted from 1.
        step: usize,
        /// The first field that differs, with what each side holds there.
        difference: Difference,
    },
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let shown = |value: &Option<Value>| {
            value
                .as_ref()
                .map_or_else(|| "nothing".to_owned(), Value::to_string)
        };
        match self {
            Self::Refused { reason } => write!(f, "the VM does not take its program: {reason}"),
            Self::Unsupported { step, what } => write!(
                f,
                "step {step} asks for {what}, which this runner does not perform"
            ),
            Self::Unplaced { step, address } => write!(
                f,
                "step {step} returned the address {address}, which has no position"
            ),
            Self::Differs { step, difference } => write!(
                f,
                "step {step} differs at the field {}: the case expects {}, and the VM gave {}",
                difference.field,
                shown(&difference.expected),
                shown(&difference.actual)
            ),
        }
    }
}

impl core::error::Error for Failure {}

/// Plays `case` on a VM of its own.
///
/// # Errors
///
/// The [`Failure`] of the first step that the VM does not pass.
pub fn play(case: &Case) -> Result<(), Failure> {
    let mut vm = None;
    let mut names = Names {
        saves: case.saves.clone(),
        ..Names::default()
    };
    let mut positions = &case.positions;
    for (step, line) in (1..).zip(&case.steps) {
        let update = case.updates.iter().find(|update| update.step == step);
        positions = update.map_or(positions, |update| &update.positions);
        let given = Given {
            case,
            update,
            positions,
        };
        let record =
            perform(given, &mut vm, &mut names, &line.step).map_err(|stopped| match stopped {
                Stopped::Refused(reason) => Failure::Refused { reason },
                Stopped::Unsupported(what) => Failure::Unsupported { step, what },
                Stopped::Unplaced(Unplaced(address)) => Failure::Unplaced {
                    step,
                    address: address.to_number(),
                },
            })?;
        if let Some(difference) = first_difference(&line.expected, &record, case.tolerance) {
            return Err(Failure::Differs { step, difference });
        }
    }
    Ok(())
}

/// What a case gives one of its steps.
#[derive(Clone, Copy)]
struct Given<'case> {
    case: &'case Case,
    /// The update that the step applies, for a `setProgram` step.
    update: Option<&'case CaseUpdate>,
    /// The positions of the addresses of the program that the step leaves the VM with.
    positions: &'case Positions,
}

/// Why a step gave no record.
enum Stopped {
    Refused(String),
    Unsupported(String),
    Unplaced(Unplaced),
}

impl From<Unplaced> for Stopped {
    fn from(unplaced: Unplaced) -> Self {
        Self::Unplaced(unplaced)
    }
}

/// Performs a `createVm` step and writes its record.
fn make(given: Given<'_>, vm: &mut Option<Vm<CorpusHost>>, step: &Value) -> Result<Value, Stopped> {
    let (Some(options), Some(offset)) = (vm_options(step), local_offset(step)) else {
        let what = "createVm with an option this runner does not read";
        return Err(Stopped::Unsupported(what.to_owned()));
    };
    let program = Program::from_bytes(&given.case.program)
        .map_err(|error| Stopped::Refused(error.to_string()))?;
    let made = Vm::new(
        Arc::new(program),
        Arc::new(spark_stdlib::library()),
        CorpusHost::at_offset(offset),
        options,
    );
    let (made, declared) = made.map_err(|error| Stopped::Refused(error.to_string()))?;
    *vm = Some(made);
    Ok(record::made("createVm", &declared, given.positions)?)
}

/// Performs a `sibling` step, whose sibling takes the place of `vm` with the same options, and writes its record.
fn sibling(
    given: Given<'_>,
    vm: &mut Vm<CorpusHost>,
    names: &mut Names,
) -> Result<Value, Unplaced> {
    let host = vm.host_mut().beside();
    let options = given.case.steps.first();
    let options = options.and_then(|line| vm_options(&line.step));
    let (made, declared) = vm.sibling(host, options.unwrap_or_default());
    *vm = made;
    names.begin_vm();
    record::made("sibling", &declared, given.positions)
}

/// Performs a `call` step and writes its record, or gives `None` where this runner does not read its name or its arguments.
fn call(
    positions: &Positions,
    vm: &mut Vm<CorpusHost>,
    step: &Value,
) -> Option<Result<Value, Unplaced>> {
    let name = step.get("name")?.as_str()?;
    let arguments = step.get("args")?.as_array()?.iter().map(surface_value);
    let arguments: Vec<SurfaceValue> = arguments.collect::<Option<_>>()?;
    vm.host_mut().take_logged();
    let record = record::called(&vm.call(name, &arguments), positions);
    let logged = vm.host_mut().take_logged();
    Some(record.and_then(|record| record::printing(record, &logged, positions)))
}

/// Performs one step and writes its record.
fn perform(
    given: Given<'_>,
    vm: &mut Option<Vm<CorpusHost>>,
    names: &mut Names,
    step: &Value,
) -> Result<Value, Stopped> {
    let Given {
        update, positions, ..
    } = given;
    let op = step.get("op").and_then(Value::as_str).unwrap_or_default();
    let arguments = step
        .as_object()
        .map_or(0, |step| step.len().saturating_sub(1));
    let unsupported = |what: &str| Err(Stopped::Unsupported(what.to_owned()));
    match (op, arguments, vm.as_mut()) {
        ("createVm", _, None) => make(given, vm, step),
        ("createVm", _, _) => unsupported("a second createVm"),
        (_, _, None) => unsupported("a step before createVm"),
        ("setProgram", 1, Some(vm)) => {
            let Some(update) = update else {
                return unsupported("a setProgram whose update was not packed");
            };
            let set = vm.set_program(&update.update);
            let set = set.map_err(|error| Stopped::Refused(error.to_string()))?;
            names.decisions.forget();
            Ok(record::program_set(&set, positions)?)
        }
        ("standing", 0, Some(vm)) => Ok(record::stood(&vm.standing(), positions)?),
        ("run", _, Some(vm)) => match run_options(step).zip(debug::breakpoints(step, positions)) {
            Some((mut options, breakpoints)) => {
                options.breakpoints = &breakpoints;
                vm.host_mut().take_logged();
                let ran = vm.run(&options);
                names.decisions.note_run(&ran, positions);
                let record = record::ran(&ran, &options, positions)?;
                let record = debug::observed(record, &ran, step, positions)?;
                Ok(record::printing(
                    record,
                    &vm.host_mut().take_logged(),
                    positions,
                )?)
            }
            None => unsupported(
                "run with an option this runner does not know, or a breakpoint that is no position of the program",
            ),
        },
        ("call", 2, Some(vm)) => match call(positions, vm, step) {
            Some(record) => Ok(record?),
            None => unsupported("a call whose name or arguments this runner does not read"),
        },
        ("global", 1, Some(vm)) => match step.get("name").and_then(Value::as_str) {
            Some(name) => Ok(record::global(&vm.global(name))),
            None => unsupported("a global with no name"),
        },
        ("start", 1 | 2, Some(vm)) => match start(positions, vm, names, step) {
            Some(record) => Ok(record?),
            None => unsupported("a start at a target or from a preset this runner does not read"),
        },
        ("sibling", 0, Some(vm)) => Ok(sibling(given, vm, names)?),
        ("choose", 1, Some(vm)) => match step.get("index").and_then(Value::as_u64) {
            Some(index) => Ok(record::chose(
                vm.choose(usize::try_from(index).unwrap_or(usize::MAX)),
            )),
            None => unsupported("a choose at an index that is no whole number from 0"),
        },
        ("stack", 0, Some(vm)) => Ok(record::stacked(&vm.stack(), positions)?),
        ("end", 0, Some(vm)) => {
            vm.end();
            Ok(json!({ "op": "end" }))
        }
        ("reset", 0, Some(vm)) => Ok(record::reset(&vm.reset(None), positions)?),
        ("reset", 1, Some(vm)) => match step.get("seed").and_then(Value::as_i64) {
            Some(seed) => Ok(record::reset(&vm.reset(Some(seed)), positions)?),
            None => unsupported("a reset with a seed that is no whole number of 64 bits"),
        },
        (op, _, Some(vm)) => {
            let record = perform_search(positions, vm, names, op, step);
            let record = record.or_else(|| perform_on_snapshots(positions, vm, names, op, step));
            let record = record.or_else(|| track::perform(positions, vm, names, op, step));
            let record = record.or_else(|| debug::perform(positions, vm, names, op, step));
            let record = record.or_else(|| perform_on_saves(positions, vm, names, op, step));
            match record.or_else(|| save_values::perform(positions, vm, names, op, step)) {
                Some(record) => Ok(record?),
                None => unsupported(&format!("the operation {op}, or an argument of it")),
            }
        }
    }
}

/// Performs a step that names the operation `op` on the verdicts a caller gives or on what the story wrote and writes its record, or gives `None` for any other step and for one with an argument this runner does not read.
fn perform_search(
    positions: &Positions,
    vm: &mut Vm<CorpusHost>,
    names: &mut Names,
    op: &str,
    step: &Value,
) -> Option<Result<Value, Unplaced>> {
    Some(Ok(match op {
        "setDecisions" => {
            vm.set_decisions(&verdicts(names, step)?);
            json!({ "op": op })
        }
        "extendDecisions" => {
            vm.extend_decisions(&verdicts(names, step)?);
            json!({ "op": op })
        }
        "decisionCursors" => {
            let cursors = vm.decision_cursors();
            for cursor in &cursors.conditions {
                names.decisions.note(Some(cursor.site), positions);
            }
            for cursor in &cursors.choices {
                names.decisions.note(cursor.site, positions);
            }
            return Some(record::cursors(&cursors, positions));
        }
        "trackWrites" => {
            vm.track_writes(match step.get("tracking")?.as_str()? {
                "on" => Tracking::On,
                "off" => Tracking::Off,
                _ => return None,
            });
            json!({ "op": op })
        }
        "takeWriteSummary" => written(vm, names)?,
        _ => return None,
    }))
}

/// The verdicts that `step` gives, or `None` where one of them names a position that no record wrote for a decision.
fn verdicts(names: &Names, step: &Value) -> Option<Vec<Verdict>> {
    let verdicts = step.get("verdicts")?.as_array()?.iter().map(|verdict| {
        let place = |field: &str| names.decisions.find(verdict.get(field)?.as_str()?);
        Some(match verdict.get("kind")?.as_str()? {
            "condition" => Verdict::Condition {
                site: place("site")??,
                value: verdict.get("value")?.as_bool()?,
            },
            "choice" => Verdict::Choice {
                site: place("site")?,
                choice: place("choice")??,
            },
            _ => return None,
        })
    });
    verdicts.collect()
}

/// Performs a `takeWriteSummary` step and writes its record, or gives `None` where the story counted a visit of what no scene, branch or label names.
fn written(vm: &mut Vm<CorpusHost>, names: &Names) -> Option<Value> {
    let summary = vm.take_write_summary();
    let program = vm.program();
    let key_of = |count: u32| {
        let symbols = 0..u32::try_from(program.symbol_count()).ok()?;
        let mut symbols = symbols.filter_map(|number| program.symbol(number));
        let symbol = symbols.find(|symbol| program.count_id(*symbol) == Some(count))?;
        let kind = program.definition(symbol)?.kind?;
        let is_named = matches!(
            kind,
            SymbolKind::Scene | SymbolKind::Branch | SymbolKind::Label
        );
        let name = program.symbol_name(symbol).filter(|_| is_named)?;
        Some(format!("visits:{}", String::from_utf8_lossy(name)))
    };
    let visits = summary.visits.iter().map(|count| key_of(*count));
    let mut record = names.refs.set(&summary.globals, &summary.tables);
    let fields = [
        ("op", json!("takeWriteSummary")),
        ("captures", json!(summary.captures)),
        ("visits", json!(visits.collect::<Option<Vec<_>>>()?)),
        ("calls", json!(summary.calls)),
        ("random", json!(summary.random)),
    ];
    record.extend(fields.map(|(name, value)| (name.to_owned(), value)));
    Some(Value::Object(record))
}

/// Performs a step that names the operation `op` on snapshots or on the beat history and writes its record, or gives `None` for any other step and for one with an argument this runner does not read.
fn perform_on_snapshots(
    positions: &Positions,
    vm: &mut Vm<CorpusHost>,
    names: &mut Names,
    op: &str,
    step: &Value,
) -> Option<Result<Value, Unplaced>> {
    let Names {
        snapshots: names,
        digests,
        ..
    } = names;
    let text = |field: &str| step.get(field).and_then(Value::as_str);
    let kind = || match text("kind")? {
        "keyframe" => Some(SnapshotKind::Keyframe),
        "delta" => Some(SnapshotKind::Delta),
        _ => None,
    };
    let placement = || match text("placement") {
        None | Some("translated") => Some(Placement::Translated),
        Some("exact") => Some(Placement::Exact),
        Some(_) => None,
    };
    let snapshot = || names.find(text("snapshot")?);
    Some(Ok(match op {
        "capture" => {
            let captured = vm.capture(kind()?);
            json!({ "op": op, "snapshot": names.name(captured, text("as")?) })
        }
        "captureBeat" => {
            let captured = vm.capture_beat(kind()?);
            json!({ "op": op, "snapshot": names.name(captured, text("as")?) })
        }
        "canRestore" => {
            json!({ "op": op, "restorable": vm.can_restore(snapshot()?, placement()?) })
        }
        "restore" => record::restored(&vm.restore(snapshot()?, placement()?)),
        "loadSnapshot" => record::loaded_snapshot(vm.load_snapshot(snapshot()?)),
        "releaseSnapshot" => {
            vm.release_snapshot(snapshot()?);
            json!({ "op": op })
        }
        "snapshotDigest" => {
            let proposed = text("as")?;
            let digest = vm.snapshot_digest(snapshot()?);
            let name = digest.map(|digest| {
                let name = digests.entry(digest);
                &*name.or_insert_with(|| proposed.to_owned())
            });
            json!({ "op": op, "digest": name })
        }
        "snapshotNeeds" => {
            let needs = vm.snapshot_needs(snapshot()?);
            json!({ "op": op, "needs": needs.map(|needs| names.known(&needs)) })
        }
        "snapshotsSize" => {
            let listed = step.get("snapshots")?.as_array()?.iter();
            let listed = listed.map(|name| names.find(name.as_str()?));
            let listed: Vec<SnapshotId> = listed.collect::<Option<_>>()?;
            json!({ "op": op, "measured": vm.snapshots_size(&listed).is_some() })
        }
        "history" => {
            let stem = text("as")?;
            let beats = vm.history();
            let beats = (1..).zip(&beats).map(|(place, beat)| {
                let name = names.name(beat.snapshot, &format!("{stem}-{place}"));
                record::beat_record(beat, &name, positions)
            });
            match beats.collect::<Result<Vec<_>, _>>() {
                Ok(beats) => json!({ "op": op, "beats": beats }),
                Err(unplaced) => return Some(Err(unplaced)),
            }
        }
        _ => return None,
    }))
}

/// Performs a step that names the operation `op` on saves and writes its record, or gives `None` for any other step and for one with an argument this runner does not read.
fn perform_on_saves(
    positions: &Positions,
    vm: &mut Vm<CorpusHost>,
    names: &mut Names,
    op: &str,
    step: &Value,
) -> Option<Result<Value, Unplaced>> {
    let text = |field: &str| step.get(field).and_then(Value::as_str);
    Some(Ok(match op {
        "toSave" => {
            let name = text("as")?;
            let saved = vm.to_save(text("gameVersion")?);
            record::saved(saved.map(|saved| {
                names.saves.insert(name.to_owned(), saved.text);
                names.watched.insert(name.to_owned(), saved.watched);
            }))
        }
        "toSaveAt" => {
            let name = text("as")?;
            let history = match text("history")? {
                "beat" => SaveHistory::Beat,
                "history" => SaveHistory::History,
                "reached" => SaveHistory::Reached,
                _ => return None,
            };
            let snapshot = names.snapshots.find(text("snapshot")?)?;
            let saved = vm.to_save_at(snapshot, text("gameVersion")?, history);
            record::saved_at(saved.map(|save| {
                names.saves.insert(name.to_owned(), save);
            }))
        }
        "canSaveAt" => {
            let snapshot = names.snapshots.find(text("snapshot")?)?;
            json!({ "op": op, "savable": vm.can_save_at(snapshot) })
        }
        "loadSave" => {
            let name = text("save")?;
            let save = names.saves.get(name)?;
            match Save::parse(save) {
                Ok(save) => {
                    let watched = match step.get("watched") {
                        Some(handed) => {
                            handed.as_bool()?.then(|| names.watched.get(name)).flatten()
                        }
                        None => None,
                    };
                    let loaded = vm.load_save(&save, watched.map_or(&[], Vec::as_slice));
                    let taken = loaded.iter().filter_map(|loaded| loaded.chose.as_ref());
                    for taken in taken {
                        names.decisions.note_menu(&taken.menu, positions);
                    }
                    return Some(record::loaded_save(&loaded, positions));
                }
                Err(error) => record::refused_save(op, &error),
            }
        }
        _ => return None,
    }))
}

/// The field of a `createVm` step that says what the host gives for its local time.
const LOCAL_OFFSET: &str = "localOffset";

/// The options that `step` sets, by their names, or `None` when the step has a field that is neither its `options` nor named in `others`.
fn options_of<'step>(
    step: &'step Value,
    others: &[&str],
) -> Option<Vec<(&'step str, &'step Value)>> {
    let mut options = Vec::new();
    for (field, value) in step.as_object()? {
        match field.as_str() {
            "op" => {}
            "options" => {
                let set = value.as_object()?.iter();
                options.extend(set.map(|(name, value)| (name.as_str(), value)));
            }
            other if others.contains(&other) => {}
            _ => return None,
        }
    }
    Some(options)
}

/// How many seconds a `createVm` step puts the host's local time ahead of UTC, which is 0 where it says nothing of it, or `None` when it gives what is no whole number of 32 bits.
fn local_offset(step: &Value) -> Option<i32> {
    let offset = step.get(LOCAL_OFFSET);
    offset.map_or(Some(0), |offset| i32::try_from(offset.as_i64()?).ok())
}

/// The options a `createVm` step sets, or `None` when it sets one this runner does not perform.
fn vm_options(step: &Value) -> Option<VmOptions> {
    let mut options = VmOptions::default();
    for (name, value) in options_of(step, &[LOCAL_OFFSET])? {
        let whole = value.as_f64().map(|number| number.max(0.0) as u32);
        match name {
            "rewindBeats" => options.rewind_beats = whole?,
            "saveHistory" => options.save_history = whole?,
            "processEscapes" => options.process_escapes = value.as_bool()?,
            "collapseWhitespace" => options.collapse_whitespace = value.as_bool()?,
            _ => return None,
        }
    }
    Some(options)
}

/// The options a `run` step sets beside its breakpoints, or `None` when it sets one this runner does not perform.
fn run_options(step: &Value) -> Option<RunOptions<'_>> {
    let mut options = RunOptions::default();
    for (name, value) in options_of(step, &[])? {
        let whole = value.as_f64().map(|number| number.max(0.0) as u64);
        match name {
            "steps" => options.steps = Some(whole?),
            "callbackSteps" => options.callback_steps = Some(whole?),
            "callDepth" => options.call_depth = Some(u32::try_from(whole?).unwrap_or(u32::MAX)),
            "tunnelAtBase" => {
                options.tunnel_at_base = match value.as_str()? {
                    "error" => TunnelAtBase::Error,
                    "end" => TunnelAtBase::End,
                    _ => return None,
                }
            }
            "recordBeatAddresses" => options.record_beat_addresses = value.as_bool()?,
            "recordExecuted" => options.record_executed = value.as_bool()?,
            "breakpoints" => {}
            "watches" => {
                options.watches = match value.as_str()? {
                    "ignore" => WatchCheck::Ignore,
                    "check" => WatchCheck::Check,
                    _ => return None,
                }
            }
            "stopAtBeats" => {
                options.beats = if value.as_bool()? {
                    Beats::Stop
                } else {
                    Beats::Pass
                }
            }
            "decisions" => {
                options.decisions = match value.as_str()? {
                    "take" => Decisions::Take,
                    "pause" => Decisions::Pause,
                    _ => return None,
                }
            }
            "within" => options.within = Some(value.as_str()?),
            "history" => {
                options.history = match value.as_str()? {
                    "record" => History::Record,
                    "skip" => History::Skip,
                    _ => return None,
                }
            }
            _ => return None,
        }
    }
    Some(options)
}

/// Starts the story at the target of `step`, from its preset where it has one, and writes the step's record. `None` when the step names a target or a value this runner does not read.
fn start(
    positions: &Positions,
    vm: &mut Vm<CorpusHost>,
    names: &Names,
    step: &Value,
) -> Option<Result<Value, Unplaced>> {
    let target = step.get("target")?.as_object()?;
    let text = |field: &str| target.get(field).and_then(Value::as_str);
    let arguments = match target.get("args") {
        Some(arguments) => {
            let arguments = arguments.as_array()?.iter().map(literal);
            Some(arguments.collect::<Option<Vec<Literal>>>()?)
        }
        None => None,
    };
    let target = match text("kind")? {
        "beginning" => StartTarget::Beginning,
        "flow" => StartTarget::Flow {
            name: text("name")?,
            arguments: arguments.as_deref().unwrap_or_default(),
        },
        "address" => StartTarget::Address {
            address: positions.address_at(text("address")?)?,
            arguments: arguments.as_deref(),
        },
        _ => return None,
    };
    let Some(preset) = step.get("preset") else {
        return Some(record::started(&vm.start(&target, None)));
    };
    let changes = Changes::read(preset.get("values")?, names)?;
    let preset = StartPreset {
        seed: preset.get("seed")?.as_i64()?,
        values: changes.values.clone(),
        ..StartPreset::default()
    };
    let started = vm.start(&target, Some(&preset));
    let mut record = record::started(&started);
    if let (Ok(record), Ok(started)) = (&mut record, started) {
        let diagnostics = record::declared(&started.declared, positions);
        record["diagnostics"] = match diagnostics {
            Ok(diagnostics) => diagnostics,
            Err(unplaced) => return Some(Err(unplaced)),
        };
        record["skipped"] = changes.skipped(&started.skipped);
    }
    Some(record)
}

/// The literal a step writes as JSON, as `corpus/README.md` gives it, or `None` for JSON that is no literal.
pub(crate) fn literal(json: &Value) -> Option<Literal> {
    if let Some(entries) = json.get("entries") {
        let entries = entries.as_array()?.iter().map(|entry| {
            let key = match entry.get("key") {
                Some(key) => Some(literal(key)?),
                None => None,
            };
            let value = literal(entry.get("value")?)?;
            Some(LiteralEntry { key, value })
        });
        return Some(Literal::Table(LiteralTable {
            entries: entries.collect::<Option<_>>()?,
            partial: json.get("partial").and_then(Value::as_bool) == Some(true),
        }));
    }
    Some(match surface_value(json)? {
        SurfaceValue::Nil => Literal::Nil,
        SurfaceValue::Bool(boolean) => Literal::Bool(boolean),
        SurfaceValue::Number(number) => Literal::Number(number),
        SurfaceValue::String(string) => Literal::String(string),
        SurfaceValue::List(_) | SurfaceValue::Map(_) => return None,
    })
}

/// The key of a table's entry that a step writes as JSON: a number or a string.
pub(crate) fn entry_key(json: &Value) -> Option<EntryKey> {
    match surface_value(json)? {
        SurfaceValue::Number(number) => Some(EntryKey::Number(number)),
        SurfaceValue::String(string) => Some(EntryKey::String(string)),
        SurfaceValue::Nil
        | SurfaceValue::Bool(_)
        | SurfaceValue::List(_)
        | SurfaceValue::Map(_) => None,
    }
}

/// The value a step writes as JSON, as `corpus/README.md` gives it, or `None` for JSON that is no value.
pub(crate) fn surface_value(json: &Value) -> Option<SurfaceValue> {
    Some(match json {
        Value::Null => SurfaceValue::Nil,
        Value::Bool(boolean) => SurfaceValue::Bool(*boolean),
        Value::Number(number) => SurfaceValue::Number(number.as_f64()?),
        Value::String(string) => SurfaceValue::String(string.as_bytes().into()),
        Value::Array(items) => {
            SurfaceValue::List(items.iter().map(surface_value).collect::<Option<_>>()?)
        }
        Value::Object(entries) => {
            if let Some(Value::String(named)) =
                entries.get("$number").filter(|_| entries.len() == 1)
            {
                return Some(SurfaceValue::Number(match named.as_str() {
                    "nan" => f64::NAN,
                    "inf" => f64::INFINITY,
                    "-inf" => f64::NEG_INFINITY,
                    "-0" => -0.0,
                    _ => return None,
                }));
            }
            let entries = entries.iter().map(|(key, value)| {
                let key = key.strip_prefix('$').unwrap_or(key);
                Some((key.as_bytes().into(), surface_value(value)?))
            });
            SurfaceValue::Map(entries.collect::<Option<_>>()?)
        }
    })
}

#[cfg(test)]
mod tests {
    use alloc::collections::BTreeMap;

    use serde_json::json;

    use super::{Case, CaseUpdate, Given, Names, Positions, perform};
    use crate::Tolerance;
    use crate::names::BEFORE_ANYTHING;
    use crate::pack::Packed;

    #[test]
    fn no_verdict_names_a_position_from_before_an_update() {
        let was = Packed::new();
        let update = CaseUpdate {
            step: 2,
            update: Packed::new().pack_anew(&was),
            positions: Positions::default(),
        };
        let case = Case {
            area: "area".to_owned(),
            name: "name".to_owned(),
            program: was.pack(),
            saves: BTreeMap::new(),
            steps: Vec::new(),
            tolerance: Tolerance::Exact,
            positions: Positions::default(),
            updates: Vec::new(),
        };
        let given = |update| Given {
            case: &case,
            update,
            positions: &case.positions,
        };
        let mut vm = None;
        let mut names = Names::default();
        let made = json!({ "op": "createVm" });
        assert!(perform(given(None), &mut vm, &mut names, &made).is_ok());
        names.decisions.note(None, &case.positions);
        assert_eq!(names.decisions.find(BEFORE_ANYTHING), Some(None));

        let set = json!({ "op": "setProgram", "edit": "edited" });
        assert!(perform(given(Some(&update)), &mut vm, &mut names, &set).is_ok());

        assert_eq!(names.decisions.find(BEFORE_ANYTHING), None);
    }
}
