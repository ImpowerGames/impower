//! The functions a VM is given for everything it asks of, or tells, its environment.
//!
//! A VM reaches its environment through its [`Host`] and nothing else, so a story given a fixed host and the same operations gives the same results on any machine. The VM calls its host only while the script runs, and a host function returns its answer and calls nothing on the VM that is calling it.

use spark_program::Address;

use crate::error::Diagnostic;

/// How many instructions a VM executes between two calls of [`Host::progress`], with each step of work that a library function counts as one more.
pub(crate) const PROGRESS_STEPS: u64 = 1024;

/// What kind of line a script printed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LogLevel {
    /// A line that `print` wrote.
    Info,
}

/// What a script asks of the player's console.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Console {
    /// To open, which `debug.console.open` asks.
    Open,
    /// To close, which `debug.console.close` asks.
    Closed,
}

/// What a VM asks of, and tells, its environment.
pub trait Host {
    /// Takes a line the script printed.
    ///
    /// `at` is the instruction that called what printed it, or `None` when there is none. `warned_before` is the warnings the operation has raised since its last line, in order, so a host can place the line among them. The operation returns them again: what its lines were given are the first warnings among its diagnostics.
    fn log(
        &mut self,
        level: LogLevel,
        text: &str,
        at: Option<Address>,
        warned_before: &[Diagnostic],
    );

    /// Seconds since the Unix epoch, for `os.time`, `os.date` and a seed that was not given.
    fn unix_time(&mut self) -> f64;

    /// Seconds on a clock that never goes back, for `os.clock`.
    fn clock(&mut self) -> f64;

    /// Seconds east of UTC in effect at `unix_time`, for `os.date` in local time.
    fn local_offset(&mut self, unix_time: f64) -> i32;

    /// Hears that the script asks for the player's console to be as `console` says. The host decides whether to act on it.
    fn toggle_console(&mut self, console: Console);

    /// Hears that the VM is still running.
    ///
    /// The VM calls it once in every 1,024 instructions it executes, and counts a step of a library function's own work, such as a byte that a search with a pattern looks at, as an instruction. It calls it with the address of the instruction it is at, or `None` when the story has run out of instructions.
    fn progress(&mut self, at: Option<Address>);
}
