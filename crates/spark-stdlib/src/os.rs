// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions follow VM/src/loslib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's `os` library: the time, and dates written and read.
//!
//! What time it is, how a clock stands and how far local time is from UTC come from the VM's host, and each such reading counts as something the operation read from outside the story. Everything else is arithmetic, so a date of a time that a script gives in UTC reads the same on every machine, and one in local time follows from the host's offset alone. A time is a whole number of seconds since the start of 1970 in UTC.

mod date;

use spark_vm::heap::{Buffer, TableId};
use spark_vm::native::{Builtin, Library, NativeContext, NativeFault};
use spark_vm::value::Value;

use crate::arguments;

use date::{Date, Zone};

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("os.clock", Builtin::new(clock));
    library.define("os.date", Builtin::new(date));
    library.define("os.difftime", Builtin::new(difftime));
    library.define("os.time", Builtin::new(time));
}

/// `os.clock()` returns the seconds on a clock that never goes back, for a script that measures how long something took.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn clock(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let seconds = context.clock();
    context.push(Value::Number(seconds));
    Ok(1)
}

/// `os.difftime(later, earlier)` returns how many seconds stand between two times, where an `earlier` that is left out is 0.
fn difftime(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let later = arguments::number(context, 0)? as i64;
    let earlier = arguments::number_given(context, 1)?.unwrap_or(0.0) as i64;
    context.push(Value::Number(later as f64 - earlier as f64));
    Ok(1)
}

/// `os.time(date)` returns the time that the table's `year`, `month`, `day`, `hour`, `min` and `sec` say in UTC, or the time now where no table is given. A `day`, `month` or `year` that is left out raises an error, an hour that is left out is noon, and a part past its range goes on into the next one. A time before 1970 is nil.
fn time(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let time = if context.value(0).is_nil() {
        Some(libm::floor(context.unix_time()))
    } else {
        let table = arguments::table(context, 0)?;
        let second = part(context, table, "sec")?.unwrap_or(0);
        let minute = part(context, table, "min")?.unwrap_or(0);
        let hour = part(context, table, "hour")?.unwrap_or(12);
        let day = needed(context, table, "day")?;
        let month = needed(context, table, "month")?;
        let year = needed(context, table, "year")?;
        let days = date::days_to(year, month, day);
        let seconds = days * 86_400 + hour * 3_600 + minute * 60 + second;
        (days >= 0 && seconds >= 0).then_some(seconds as f64)
    };
    context.push(time.map_or(Value::Nil, Value::Number));
    Ok(1)
}

/// The whole number of 32 bits that `table` itself holds under `name`, or that the string there reads as.
fn part(
    context: &mut NativeContext<'_>,
    table: TableId,
    name: &str,
) -> Result<Option<i64>, NativeFault> {
    let key = context.string(name.as_bytes())?;
    let held = context.raw_get(table, key);
    Ok(context.number(held).map(|held| i64::from(held as i32)))
}

/// The whole number that [`part`] gives, or the error for a date that lacks it.
fn needed(context: &mut NativeContext<'_>, table: TableId, name: &str) -> Result<i64, NativeFault> {
    let held = part(context, table, name)?;
    held.ok_or_else(|| context.error(format_args!("field '{name}' missing in date table")))
}

/// `os.date(format, time)` returns the time, or the time now, as the format writes it, where each `%` and the letter after it stand for a part of the date as in C's `strftime`. A format that begins with `!` writes it in UTC, and any other in the host's local time. The format `*t` gives a table of the date's parts. A letter that stands for nothing raises an error. A time before 1970 has no local date, and one whose year 32 bits do not hold no date, which is nil.
fn date(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let format = Buffer::of(&arguments::string_or(context, 0, b"%c")?)?;
    let format = format.bytes();
    let time = match arguments::number_given(context, 1)? {
        Some(time) => time as i64,
        None => libm::floor(context.unix_time()) as i64,
    };
    let (format, date) = match format.strip_prefix(b"!") {
        Some(format) => (format, Date::at(time, Zone::Utc)),
        None if time < 0 => (format, None),
        None => (format, local(context, time)),
    };
    let Some(date) = date else {
        context.push(Value::Nil);
        return Ok(1);
    };
    let written = if format.starts_with(b"*t") && format.len() == 2 {
        Value::Table(parts(context, &date)?)
    } else {
        let written = date.written(format)?;
        let written = written
            .ok_or_else(|| arguments::refused(context, 0, "invalid conversion specifier"))?;
        context.string(written.bytes())?
    };
    context.push(written);
    Ok(1)
}

/// The date at `time` in the host's local time. The host says how far that is from UTC at a time and not whether summer time is in effect, which is so where it is further ahead than at the start of January or of July, whichever of the two is less.
fn local(context: &mut NativeContext<'_>, time: i64) -> Option<Date> {
    let year = Date::at(time, Zone::Utc)?.year();
    let of_year = |month| (date::days_to(year, month, 1) * 86_400) as f64;
    let [offset, january, july] = context.local_offsets([time as f64, of_year(1), of_year(7)]);
    let zone = Zone::Local {
        offset,
        summer: offset > january.min(july),
    };
    Date::at(time, zone)
}

/// A table of the parts of `date`, under the names that [`time`] reads them by, with the day of the week and of the year, each counted from 1, and whether it is summer time.
fn parts(context: &mut NativeContext<'_>, date: &Date) -> Result<TableId, NativeFault> {
    let numbers = date.parts();
    let table = context.new_table(0, numbers.len().saturating_add(1))?;
    for (name, number) in numbers {
        let name = context.string(name.as_bytes())?;
        context.raw_set(table, name, Value::Number(number as f64))?;
    }
    let name = context.string(b"isdst")?;
    context.raw_set(table, name, Value::Bool(date.is_summer()))?;
    Ok(table)
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::sync::Arc;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed};
    use spark_program::{Address, Program};
    use spark_vm::{Diagnostic, Host, LogLevel, SurfaceValue, Vm, VmOptions};

    use crate::fixture::{number, text};

    /// A host whose time is 10:04:05.75 on 6 July 2026 in UTC and whose clock reads 12.5, one hour ahead of UTC from April to October and at UTC in the other months where `summer`, and otherwise `offset` seconds ahead all year.
    #[derive(Clone, Copy, Debug)]
    enum Place {
        Fixed(i32),
        Summer,
    }

    const NOW: f64 = 1_783_332_245.75;

    impl Host for Place {
        fn log(&mut self, _: LogLevel, _: &str, _: Option<Address>, _: &[Diagnostic]) {}

        fn unix_time(&mut self) -> f64 {
            NOW
        }

        fn clock(&mut self) -> f64 {
            12.5
        }

        fn local_offset(&mut self, unix_time: f64) -> i32 {
            match self {
                Self::Fixed(offset) => *offset,
                Self::Summer => {
                    let day = (unix_time / 86_400.0).rem_euclid(365.25);
                    if (90.0..300.0).contains(&day) {
                        3600
                    } else {
                        0
                    }
                }
            }
        }

        fn toggle_console(&mut self, _: spark_vm::Console) {}

        fn progress(&mut self, _: Option<Address>) {}
    }

    /// What a call of the library function `name` with the constants `given` returns at `place`, and how much it read from outside the story.
    fn asked(place: Place, name: &str, given: &[Code]) -> (Vec<SurfaceValue>, u32) {
        let mut code = given.to_vec();
        code.extend([
            Code::call_std(name, u16::try_from(given.len()).unwrap()),
            Code::Return,
        ]);
        let mut story = Packed::new();
        story.function(Function::named("main").body(&code));
        let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
        let library = Arc::new(crate::library());
        let (mut vm, _) = Vm::new(program, library, place, VmOptions::default()).unwrap();
        let called = vm.call("main", &[]).unwrap();
        (called.values, called.ambient_reads)
    }

    fn written(place: Place, format: &str, time: &[Code]) -> (String, u32) {
        let given = [&[Code::str(format)], time].concat();
        let (values, reads) = asked(place, "os.date", &given);
        let [SurfaceValue::String(written)] = &values[..] else {
            panic!("{values:?}");
        };
        (String::from_utf8(written.to_vec()).unwrap(), reads)
    }

    #[test]
    fn the_time_and_the_clock_are_the_host_s_and_each_is_read_from_outside_the_story() {
        let place = Place::Fixed(0);

        assert_eq!(
            asked(place, "os.time", &[]),
            (Vec::from([number(1_783_332_245.0)]), 1)
        );
        assert_eq!(
            asked(place, "os.clock", &[]),
            (Vec::from([number(12.5)]), 1)
        );
    }

    #[test]
    fn a_date_in_utc_reads_the_host_s_time_alone_and_one_of_a_given_time_reads_nothing() {
        let place = Place::Fixed(19_800);
        let form = "!%Y-%m-%d %H:%M:%S %z %Z";

        assert_eq!(
            written(place, form, &[]),
            ("2026-07-06 10:04:05 +0000 GMT".into(), 1)
        );
        assert_eq!(
            written(place, form, &[Code::Int(0)]),
            ("1970-01-01 00:00:00 +0000 GMT".into(), 0)
        );
    }

    #[test]
    fn a_local_date_is_the_host_s_offset_from_utc_which_is_read_once() {
        let form = "%Y-%m-%d %H:%M:%S %z %Z";
        let at = |offset, time: &[Code]| written(Place::Fixed(offset), form, time);

        assert_eq!(
            at(19_800, &[]),
            ("2026-07-06 15:34:05 +0530 UTC+0530".into(), 2)
        );
        assert_eq!(
            at(-14_400, &[Code::Int(0)]),
            ("1969-12-31 20:00:00 -0400 UTC-0400".into(), 1)
        );
        assert_eq!(
            at(0, &[Code::Int(0)]),
            ("1970-01-01 00:00:00 +0000 UTC".into(), 1)
        );
    }

    #[test]
    fn summer_time_is_where_the_offset_is_above_the_least_of_the_year() {
        let in_summer = |place, time| {
            let (values, _) = asked(place, "os.date", &[Code::str("*t"), Code::Int(time)]);
            let [SurfaceValue::Map(parts)] = &values[..] else {
                panic!("{values:?}");
            };
            parts.last().cloned().unwrap()
        };
        let summer = |summer| (b"isdst"[..].into(), SurfaceValue::Bool(summer));

        assert_eq!(in_summer(Place::Summer, 1_783_332_245), summer(true));
        assert_eq!(in_summer(Place::Summer, 1_768_000_000), summer(false));
        assert_eq!(in_summer(Place::Fixed(3600), 1_783_332_245), summer(false));
    }

    #[test]
    fn a_time_before_1970_has_a_date_in_utc_alone() {
        let place = Place::Fixed(0);
        let date = |format| asked(place, "os.date", &[Code::str(format), Code::Int(-1)]).0;

        assert_eq!(date("%Y"), [SurfaceValue::Nil]);
        assert_eq!(date("!%Y"), [text("1969")]);
    }
}
