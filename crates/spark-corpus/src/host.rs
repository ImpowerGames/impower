//! The host every case is played with, which gives the same answers on every machine.

use spark_program::Address;
use spark_vm::{Host, LogLevel};

/// Midnight UTC on 19 May 2026, in seconds since the Unix epoch.
const UNIX_TIME: f64 = 1_779_148_800.0;

/// The host of `corpus/README.md` as far as this VM calls it: a fixed time, a clock and a local offset of 0, and nothing done with a progress call. That host keeps each printed line for its step's record. This one keeps none, and a record holds no `logged`, because no instruction this VM runs prints.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CorpusHost;

impl Host for CorpusHost {
    fn log(&mut self, _level: LogLevel, _text: &str) {}

    fn unix_time(&mut self) -> f64 {
        UNIX_TIME
    }

    fn clock(&mut self) -> f64 {
        0.0
    }

    fn local_offset(&mut self, _unix_time: f64) -> i32 {
        0
    }

    fn progress(&mut self, _at: Option<Address>) {}
}
