//! The host a JavaScript caller gives a VM: an object with the functions the VM asks of its environment.
//!
//! A [`JsHost`] is that object as the VM holds it. Each function of [`Host`] calls the object's function of the same name in camel case, with numbers as JavaScript numbers and an address that is not there as `null`, and returns what it answered.

use spark_program::Address;
use spark_vm::{Host, LogLevel};
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;

#[wasm_bindgen]
unsafe extern "C" {
    /// An object with the functions `log`, `unixTime`, `clock`, `localOffset` and `progress`.
    pub type JsHost;

    #[wasm_bindgen(method, js_name = log)]
    fn js_log(this: &JsHost, level: &str, text: &str);

    #[wasm_bindgen(method, js_name = unixTime)]
    fn js_unix_time(this: &JsHost) -> f64;

    #[wasm_bindgen(method, js_name = clock)]
    fn js_clock(this: &JsHost) -> f64;

    #[wasm_bindgen(method, js_name = localOffset)]
    fn js_local_offset(this: &JsHost, unix_time: f64) -> f64;

    #[wasm_bindgen(method, js_name = progress)]
    fn js_progress(this: &JsHost, at: JsValue);
}

impl Host for JsHost {
    fn log(&mut self, level: LogLevel, text: &str) {
        let level = match level {
            LogLevel::Info => "info",
        };
        self.js_log(level, text);
    }

    fn unix_time(&mut self) -> f64 {
        self.js_unix_time()
    }

    fn clock(&mut self) -> f64 {
        self.js_clock()
    }

    fn local_offset(&mut self, unix_time: f64) -> i32 {
        self.js_local_offset(unix_time) as i32
    }

    fn progress(&mut self, at: Option<Address>) {
        let at = at.map_or(JsValue::NULL, |at| JsValue::from_f64(at.to_number() as f64));
        self.js_progress(at);
    }
}
