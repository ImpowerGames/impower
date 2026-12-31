//! A date of the Gregorian calendar, worked out from a time and written as C's `strftime` writes it in the C locale.

use alloc::format;
use alloc::string::String;

use spark_vm::heap::{Buffer, NoMemory};

/// How many seconds a day has.
const DAY: i64 = 86_400;

/// How many days before the start of 1970 the calendar's reckoning by days begins, which is the first of March of the year 0.
const BEFORE_1970: i64 = 719_468;

/// How many days 400 years have, after which the calendar repeats itself.
const ERA: i64 = 146_097;

const WEEKDAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

/// Where a date's hours are counted.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Zone {
    /// UTC.
    Utc,
    /// The host's local time.
    Local {
        /// How many seconds it is ahead of UTC.
        offset: i32,
        /// Whether summer time is in effect.
        summer: bool,
    },
}

impl Zone {
    /// How many seconds the zone is ahead of UTC.
    fn offset(self) -> i64 {
        match self {
            Self::Utc => 0,
            Self::Local { offset, .. } => i64::from(offset),
        }
    }

    /// The offset as `%z` writes it: a sign, and two digits for the hours and for the minutes.
    fn written(self) -> String {
        let minutes = self.offset() / 60;
        let sign = if minutes < 0 { '-' } else { '+' };
        let minutes = minutes.abs();
        format!("{sign}{:02}{:02}", minutes / 60, minutes % 60)
    }

    /// What `%Z` writes: the name UTC has in C, and for local time, which the host gives no name for, how far it is from UTC.
    fn name(self) -> String {
        match self {
            Self::Utc => "GMT".into(),
            Self::Local { offset: 0, .. } => "UTC".into(),
            Self::Local { .. } => format!("UTC{}", self.written()),
        }
    }
}

/// A date with its time of day. The day of the week and the day of the year are counted from 0, and the month from 1.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Date {
    year: i64,
    month: i64,
    day: i64,
    hour: i64,
    minute: i64,
    second: i64,
    weekday: i64,
    yearday: i64,
    zone: Zone,
}

impl Date {
    /// The date in `zone` at the time `time`, or `None` where the year is no whole number of 32 bits.
    pub(super) fn at(time: i64, zone: Zone) -> Option<Self> {
        let time = time.checked_add(zone.offset())?;
        let (days, second) = (time.div_euclid(DAY), time.rem_euclid(DAY));
        let since = days.checked_add(BEFORE_1970)?;
        let (era, of_era) = (since.div_euclid(ERA), since.rem_euclid(ERA));
        let year_of_era = (of_era - of_era / 1_460 + of_era / 36_524 - of_era / 146_096) / 365;
        let of_year = of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        let from_march = (5 * of_year + 2) / 153;
        let day = of_year - (153 * from_march + 2) / 5 + 1;
        let month = if from_march < 10 {
            from_march + 3
        } else {
            from_march - 9
        };
        let year = year_of_era + era * 400 + i64::from(month <= 2);
        i32::try_from(year).ok()?;
        let is_leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
        let yearday = if from_march < 10 {
            of_year + 59 + i64::from(is_leap)
        } else {
            of_year - 306
        };
        Some(Self {
            year,
            month,
            day,
            hour: second / 3_600,
            minute: second / 60 % 60,
            second: second % 60,
            weekday: (days + 4).rem_euclid(7),
            yearday,
            zone,
        })
    }

    /// The year.
    pub(super) const fn year(&self) -> i64 {
        self.year
    }

    /// Whether summer time is in effect.
    pub(super) const fn is_summer(&self) -> bool {
        matches!(self.zone, Zone::Local { summer: true, .. })
    }

    /// The parts that `os.date("*t")` gives as numbers, by their names.
    pub(super) const fn parts(&self) -> [(&'static str, i64); 8] {
        [
            ("sec", self.second),
            ("min", self.minute),
            ("hour", self.hour),
            ("day", self.day),
            ("month", self.month),
            ("year", self.year),
            ("wday", self.weekday + 1),
            ("yday", self.yearday + 1),
        ]
    }

    /// The date as `format` writes it, or `None` where a `%` in it stands before a letter that writes nothing. A `%` at the format's end is written as it is.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for what the format writes.
    pub(super) fn written(&self, format: &[u8]) -> Result<Option<Buffer>, NoMemory> {
        let mut written = Buffer::default();
        let mut rest = format;
        while let Some((byte, after)) = rest.split_first() {
            rest = after;
            match after.split_first() {
                Some((letter, after)) if *byte == b'%' => {
                    let Some(part) = self.part(*letter) else {
                        return Ok(None);
                    };
                    written.add(part.as_bytes())?;
                    rest = after;
                }
                _ => written.add(&[*byte])?,
            }
        }
        Ok(Some(written))
    }

    /// What `%` and `letter` write, or `None` where they stand for nothing.
    fn part(&self, letter: u8) -> Option<String> {
        let name = |names: &[&'static str], place: i64| {
            let place = usize::try_from(place).unwrap_or(0);
            names.get(place).copied().unwrap_or_default()
        };
        let weekday = name(&WEEKDAYS, self.weekday);
        let month = name(&MONTHS, self.month - 1);
        let short = |name: &'static str| name.get(..3).unwrap_or(name);
        let hour = (self.hour + 11) % 12 + 1;
        let clock = format!("{:02}:{:02}:{:02}", self.hour, self.minute, self.second);
        let century = self.year.rem_euclid(100);
        Some(match letter {
            b'%' => "%".into(),
            b'A' => weekday.into(),
            b'a' => short(weekday).into(),
            b'B' => month.into(),
            b'b' => short(month).into(),
            b'c' => {
                let (weekday, month) = (short(weekday), short(month));
                format!("{weekday} {month} {:2} {clock} {}", self.day, self.year)
            }
            b'd' => format!("{:02}", self.day),
            b'H' => format!("{:02}", self.hour),
            b'I' => format!("{hour:02}"),
            b'j' => format!("{:03}", self.yearday + 1),
            b'M' => format!("{:02}", self.minute),
            b'm' => format!("{:02}", self.month),
            b'p' => if self.hour < 12 { "AM" } else { "PM" }.into(),
            b'S' => format!("{:02}", self.second),
            b'U' => self.week(self.weekday),
            b'W' => self.week((self.weekday + 6) % 7),
            b'w' => format!("{}", self.weekday),
            b'X' => clock,
            b'x' => format!("{:02}/{:02}/{century:02}", self.month, self.day),
            b'Y' => format!("{}", self.year),
            b'y' => format!("{century:02}"),
            b'Z' => self.zone.name(),
            b'z' => self.zone.written(),
            _ => return None,
        })
    }

    /// The number of the date's week in its year, where `into` is how many days its week had before it. The days before the first whole week are in week 0.
    fn week(&self, into: i64) -> String {
        format!("{:02}", (self.yearday + 7 - into) / 7)
    }
}

/// How many days stand between the start of 1970 and the day `day` of the month `month` of the year `year`, each a whole number of 32 bits, counted from 1. A month or a day past its range is one of a later or an earlier year or month, as `os_timegm` of Luau's `loslib.cpp` counts it, which divides towards 0 and so is a day or two off for some months before the first.
pub(super) const fn days_to(year: i64, month: i64, day: i64) -> i64 {
    let of_year = month - 1;
    let years = if of_year % 12 < 2 { 1 } else { 0 } - of_year / 12;
    let year = year + 4_800 - years;
    let from_march = month + 12 * years - 3;
    let julian =
        day + (153 * from_march + 2) / 5 + 365 * year + year / 4 - year / 100 + year / 400 - 32_045;
    julian - 2_440_588
}

#[cfg(test)]
mod tests {
    use alloc::string::String;

    use super::{Date, Zone, days_to};
    use spark_vm::heap::Buffer;

    fn written(time: i64, format: &str) -> String {
        let written = Date::at(time, Zone::Utc)
            .unwrap()
            .written(format.as_bytes());
        String::from_utf8(written.unwrap().unwrap().into_bytes()).unwrap()
    }

    #[test]
    fn a_date_comes_back_from_its_days_across_leap_years_and_centuries() {
        for (year, month, day) in [
            (1969, 12, 31),
            (1970, 1, 1),
            (1972, 2, 29),
            (1999, 12, 31),
            (2000, 2, 29),
            (2000, 3, 1),
            (2100, 2, 28),
            (2100, 3, 1),
            (9999, 12, 31),
        ] {
            let date = Date::at(days_to(year, month, day) * 86_400, Zone::Utc).unwrap();

            assert_eq!((date.year, date.month, date.day), (year, month, day));
            assert_eq!(
                date.yearday,
                days_to(year, month, day) - days_to(year, 1, 1)
            );
        }
    }

    #[test]
    fn a_year_past_9999_is_written_in_full_and_one_past_32_bits_is_no_date() {
        assert_eq!(written(253_402_300_800, "%Y %y"), "10000 00");
        assert_eq!(written(-62_135_596_801, "%Y-%m-%d"), "0-12-31");
        assert_eq!(Date::at(i64::MAX, Zone::Utc), None);
        assert_eq!(Date::at(i64::MIN, Zone::Utc), None);
        assert_eq!(Date::at(70_000_000_000_000_000, Zone::Utc), None);
    }

    #[test]
    fn a_letter_that_stands_for_nothing_writes_no_date() {
        let date = Date::at(0, Zone::Utc).unwrap();

        assert_eq!(date.written(b"%Q"), Ok(None));
        assert_eq!(date.written(b"%Ex"), Ok(None));
        assert_eq!(date.written(b"%%%"), Ok(Some(Buffer::of(b"%%").unwrap())));
    }
}
