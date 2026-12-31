//! The host a JavaScript caller gives a VM: an object with the functions the VM asks of its environment.
//!
//! A [`JsHost`] is that object, and [`CatchingHost`] is the host a VM holds over it. Each function of [`Host`] calls the object's function of the same name in camel case, with numbers as JavaScript numbers, an address that is not there as `null` and the warnings before a printed line as a list of diagnostics in wire form. A function that throws unwinds nothing of the VM: the import catches what it threw, [`CatchingHost`] keeps it, answers the VM with a zero or with nothing, and calls the object no more until the boundary has taken what was thrown, which it throws once the VM's own call has returned.

use spark_program::Address;
use spark_vm::{Console, Diagnostic, Host, LogLevel};
use spark_wire::result;
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;

#[wasm_bindgen]
unsafe extern "C" {
    /// An object with the functions `log`, `unixTime`, `clock`, `localOffset`, `toggleConsole` and `progress`.
    pub type JsHost;

    #[wasm_bindgen(method, catch, js_name = log)]
    fn js_log(
        this: &JsHost,
        level: &str,
        text: &str,
        at: JsValue,
        warned_before: &[u8],
    ) -> Result<(), JsValue>;

    #[wasm_bindgen(method, catch, js_name = unixTime)]
    fn js_unix_time(this: &JsHost) -> Result<f64, JsValue>;

    #[wasm_bindgen(method, catch, js_name = clock)]
    fn js_clock(this: &JsHost) -> Result<f64, JsValue>;

    #[wasm_bindgen(method, catch, js_name = localOffset)]
    fn js_local_offset(this: &JsHost, unix_time: f64) -> Result<f64, JsValue>;

    #[wasm_bindgen(method, catch, js_name = toggleConsole)]
    fn js_toggle_console(this: &JsHost, open: bool) -> Result<(), JsValue>;

    #[wasm_bindgen(method, catch, js_name = progress)]
    fn js_progress(this: &JsHost, at: JsValue) -> Result<(), JsValue>;
}

/// The host a VM holds: a JavaScript object, and what one of its functions threw.
pub(crate) struct CatchingHost {
    host: JsHost,
    thrown: Option<JsValue>,
}

impl CatchingHost {
    /// The host that calls the functions of `host`.
    pub(crate) const fn new(host: JsHost) -> Self {
        Self { host, thrown: None }
    }

    /// Takes what a function of the host threw since the last take, or `None` when none threw.
    pub(crate) fn take_thrown(&mut self) -> Option<JsValue> {
        self.thrown.take()
    }

    /// Asks a function of the host and gives its answer. A function that throws, and every call after it until what it threw is taken, answers `T::default()`.
    fn ask<T: Default>(&mut self, call: impl FnOnce(&JsHost) -> Result<T, JsValue>) -> T {
        if self.thrown.is_some() {
            return T::default();
        }
        call(&self.host).unwrap_or_else(|thrown| {
            self.thrown = Some(thrown);
            T::default()
        })
    }
}

impl Host for CatchingHost {
    fn log(
        &mut self,
        level: LogLevel,
        text: &str,
        at: Option<Address>,
        warned_before: &[Diagnostic],
    ) {
        let level = match level {
            LogLevel::Info => "info",
        };
        let warned = result::diagnostics(warned_before);
        self.ask(|host| host.js_log(level, text, number_or_null(at), &warned));
    }

    fn unix_time(&mut self) -> f64 {
        self.ask(JsHost::js_unix_time)
    }

    fn clock(&mut self) -> f64 {
        self.ask(JsHost::js_clock)
    }

    fn local_offset(&mut self, unix_time: f64) -> i32 {
        self.ask(|host| host.js_local_offset(unix_time)) as i32
    }

    fn toggle_console(&mut self, console: Console) {
        self.ask(|host| host.js_toggle_console(console == Console::Open));
    }

    fn progress(&mut self, at: Option<Address>) {
        self.ask(|host| host.js_progress(number_or_null(at)));
    }
}

/// An address as JavaScript has it: its number, or `null` for none.
fn number_or_null(address: Option<Address>) -> JsValue {
    address.map_or(JsValue::NULL, |at| JsValue::from_f64(at.to_number() as f64))
}
