//! Playing a case: performing its steps in order on one VM and comparing each record.
//!
//! [`play`] follows Running a case of `corpus/README.md`. It calls the operation each step names, writes what the operation returned as a record, and compares that record with the one the case expects. A case passes when every record matches, and otherwise fails with a [`Failure`] that says at which step and why. A step this runner cannot perform, or a program the VM does not accept, fails the case too: a case passes only by playing to its end.

use alloc::sync::Arc;
use core::fmt;

use serde_json::Value;
use spark_program::Program;
use spark_vm::Vm;

use crate::case::Case;
use crate::compare::{Difference, first_difference};
use crate::host::CorpusHost;
use crate::record::{self, Unplaced};

/// Why a case did not pass.
#[derive(Clone, Debug, PartialEq)]
pub enum Failure {
    /// The VM made no story of the case's program.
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
            Self::Refused { reason } => write!(f, "the VM made no story of its program: {reason}"),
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
    for (step, line) in (1..).zip(&case.steps) {
        let record = perform(case, &mut vm, &line.step).map_err(|stopped| match stopped {
            Stopped::Refused(reason) => Failure::Refused { reason },
            Stopped::Unsupported(what) => Failure::Unsupported { step, what },
            Stopped::Unplaced(Unplaced(address)) => Failure::Unplaced {
                step,
                address: address.to_number(),
            },
        })?;
        if let Some(difference) = first_difference(&line.expected, &record) {
            return Err(Failure::Differs { step, difference });
        }
    }
    Ok(())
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

/// Performs one step and writes its record.
fn perform(case: &Case, vm: &mut Option<Vm<CorpusHost>>, step: &Value) -> Result<Value, Stopped> {
    let op = step.get("op").and_then(Value::as_str).unwrap_or_default();
    let arguments = step
        .as_object()
        .map_or(0, |step| step.len().saturating_sub(1));
    let unsupported = |what: &str| Err(Stopped::Unsupported(what.to_owned()));
    match (op, arguments, vm.as_mut()) {
        ("createVm", 0, None) => {
            let program = Program::from_bytes(&case.program)
                .map_err(|error| Stopped::Refused(error.to_string()))?;
            let made = Vm::new(
                Arc::new(program),
                Arc::new(spark_stdlib::library()),
                CorpusHost,
            );
            let (made, declared) = made.map_err(|error| Stopped::Refused(error.to_string()))?;
            *vm = Some(made);
            Ok(record::created(&declared, case)?)
        }
        ("createVm", _, _) => unsupported("createVm with options, or a second createVm"),
        (_, _, None) => unsupported("a step before createVm"),
        ("standing", 0, Some(vm)) => Ok(record::stood(&vm.standing(), case)?),
        ("run", 0, Some(vm)) => Ok(record::ran(&vm.run(), case)?),
        ("run", _, Some(_)) => unsupported("run with options"),
        ("start", 1, Some(vm))
            if step.pointer("/target/kind").and_then(Value::as_str) == Some("beginning") =>
        {
            vm.start();
            Ok(record::started())
        }
        ("start", _, Some(_)) => {
            unsupported("start at another target than the beginning, or with a preset")
        }
        (op, _, Some(_)) => unsupported(&format!("the operation {op}")),
    }
}
