//! The host every case is played with, which gives the same answers on every machine.

use core::mem;

use spark_program::Address;
use spark_vm::{Console, Diagnostic, Host, LogLevel};

/// Midnight UTC on 19 May 2026, in seconds since the Unix epoch.
const UNIX_TIME: f64 = 1_779_148_800.0;

/// A line the script printed, as the host is told of it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoggedLine {
    /// The line.
    pub text: String,
    /// The instruction that printed it.
    pub address: Option<Address>,
    /// The warnings raised since the line before it.
    pub warned_before: Vec<Diagnostic>,
}

/// The host of `corpus/README.md` as far as this VM calls it: a fixed time, a clock that reads 0, the local offset a case gives it or 0, and nothing done with a progress call or the player's console. It keeps each printed line until [`CorpusHost::take_logged`] takes it for a step's record.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CorpusHost {
    local_offset: i32,
    logged: Vec<LoggedLine>,
}

impl CorpusHost {
    /// A host that has kept no line.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// A host whose local time is `local_offset` seconds ahead of UTC and that has kept no line.
    pub(crate) fn at_offset(local_offset: i32) -> Self {
        Self {
            local_offset,
            ..Self::default()
        }
    }

    /// A host for another VM beside the one that has this one, which answers as this one does and has kept no line.
    pub(crate) fn beside(&self) -> Self {
        Self::at_offset(self.local_offset)
    }

    /// Takes the lines the script printed since the last take, in order.
    pub fn take_logged(&mut self) -> Vec<LoggedLine> {
        mem::take(&mut self.logged)
    }
}

impl Host for CorpusHost {
    fn log(
        &mut self,
        _level: LogLevel,
        text: &str,
        at: Option<Address>,
        warned_before: &[Diagnostic],
    ) {
        self.logged.push(LoggedLine {
            text: text.to_owned(),
            address: at,
            warned_before: warned_before.to_vec(),
        });
    }

    fn unix_time(&mut self) -> f64 {
        UNIX_TIME
    }

    fn clock(&mut self) -> f64 {
        0.0
    }

    fn local_offset(&mut self, _unix_time: f64) -> i32 {
        self.local_offset
    }

    fn toggle_console(&mut self, _console: Console) {}

    fn progress(&mut self, _at: Option<Address>) {}
}
