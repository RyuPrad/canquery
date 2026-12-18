//! Bilingual period inference for sample values and column labels.
//! The date spellings and ambiguity rules mirror services/charts/periods.js.
use chrono::{Datelike, NaiveDate, Utc};
use regex::{Captures, Regex, RegexSet};
use rustc_hash::FxHashSet;
use serde_json::{json, Value};
use std::borrow::Cow;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

fn fold(text: &str) -> Cow<'_, str> {
    if text.is_ascii()
        && !text
            .as_bytes()
            .iter()
            .any(|b| b.is_ascii_whitespace() || *b == 0x0b)
    {
        if text.as_bytes().iter().any(u8::is_ascii_uppercase) {
            return Cow::Owned(text.to_ascii_lowercase());
        }
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let mut space = false;
    for ch in text.nfkd() {
        if ('\u{300}'..='\u{36f}').contains(&ch) {
            continue;
        }
        if crate::vocab::js_space(ch) {
            space = !out.is_empty();
            continue;
        }
        if space {
            out.push(' ');
            space = false;
        }
        out.push(match ch {
            '\u{2012}'..='\u{2015}' | '\u{2212}' => '-',
            other => other,
        });
    }
    Cow::Owned(out.to_lowercase())
}

fn month_of(text: &str) -> Option<i32> {
    Some(match text.strip_suffix('.').unwrap_or(text) {
        "jan" | "january" | "janv" | "janvier" => 1,
        "feb" | "february" | "fev" | "fevr" | "fevrier" => 2,
        "mar" | "march" | "mars" => 3,
        "apr" | "april" | "avr" | "avril" => 4,
        "may" | "mai" => 5,
        "jun" | "june" | "juin" => 6,
        "jul" | "july" | "juil" | "juillet" => 7,
        "aug" | "august" | "aout" => 8,
        "sep" | "sept" | "september" | "septembre" => 9,
        "oct" | "october" | "octobre" => 10,
        "nov" | "november" | "novembre" => 11,
        "dec" | "december" | "decembre" => 12,
        _ => return None,
    })
}

// A prefix such as "jui" needs the other end of a quarter to distinguish
// juin from juillet.
fn month_candidates(word: &str) -> Vec<i32> {
    if let Some(m) = month_of(word) {
        return vec![m];
    }
    if word.len() < 3 {
        return Vec::new();
    }
    const FULL: [[&str; 2]; 12] = [
        ["january", "janvier"],
        ["february", "fevrier"],
        ["march", "mars"],
        ["april", "avril"],
        ["may", "mai"],
        ["june", "juin"],
        ["july", "juillet"],
        ["august", "aout"],
        ["september", "septembre"],
        ["october", "octobre"],
        ["november", "novembre"],
        ["december", "decembre"],
    ];
    FULL.iter()
        .enumerate()
        .filter_map(|(i, names)| {
            names
                .iter()
                .any(|s| s.starts_with(word))
                .then_some(i as i32 + 1)
        })
        .collect()
}

fn full_year(year: i32) -> i32 {
    if year >= 100 {
        year
    } else if year <= Utc::now().year() % 100 + 10 {
        2000 + year
    } else {
        1900 + year
    }
}

fn day(year: i32, month: i32, day: i32) -> Option<i32> {
    // Date.UTC maps years 0..99 to 1900..1999, which fails the JS round trip.
    if year < 100 {
        return None;
    }
    let date = NaiveDate::from_ymd_opt(year, month as u32, day as u32)?;
    Some(date.num_days_from_ce() - 719_163)
}

fn consecutive(first: i32, next: &str) -> bool {
    let second = next.parse::<i32>().unwrap();
    if next.len() == 2 {
        second == (first + 1) % 100
    } else {
        second == first + 1
    }
}

fn num(m: &Captures<'_>, i: usize) -> i32 {
    // Calls only refer to bounded decimal capture groups in the patterns below.
    m[i].parse::<i32>().unwrap()
}

pub fn parse_part(value: &str, part: &str) -> Option<i32> {
    let folded = fold(value);
    let text = folded.as_ref();
    if part == "quarter" {
        let q = text
            .strip_prefix('q')
            .or_else(|| text.strip_prefix('t'))
            .unwrap_or(text);
        return match q.as_bytes() {
            [n @ b'1'..=b'4'] => Some((n - b'0') as i32),
            _ => None,
        };
    }
    if let Some(m) = month_of(text) {
        return Some(m);
    }
    match text.as_bytes() {
        [n @ b'1'..=b'9'] | [b'0', n @ b'1'..=b'9'] => Some((n - b'0') as i32),
        [b'1', n @ b'0'..=b'2'] => Some(10 + (n - b'0') as i32),
        _ => None,
    }
}

// Ties prefer fiscal years and then the first format in lexical order.
#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(usize)]
enum Kind {
    Fiscal,
    Date,
    Iso,
    MonthName,
    Month,
    QuarterName,
    Quarter,
    Year,
}
const KINDS: [Kind; 8] = [
    Kind::Fiscal,
    Kind::Date,
    Kind::Iso,
    Kind::MonthName,
    Kind::Month,
    Kind::QuarterName,
    Kind::Quarter,
    Kind::Year,
];
impl Kind {
    fn format(self) -> &'static str {
        match self {
            Self::Fiscal => "fiscal_year",
            Self::Date => "day_month_year",
            Self::Iso => "iso_date",
            Self::MonthName => "month_name",
            Self::Month => "month_year",
            Self::QuarterName => "quarter_name",
            Self::Quarter => "quarter_year",
            Self::Year => "year",
        }
    }

    fn grain(self) -> &'static str {
        match self {
            Self::Fiscal => "fiscal_year",
            Self::Date | Self::Iso => "day",
            Self::MonthName | Self::Month => "month",
            Self::QuarterName | Self::Quarter => "quarter",
            Self::Year => "year",
        }
    }
}

// One pass rules out text with no possible period reading. Only matching
// patterns need their captures. A fiscal span can also name a month.
const CELL_PATTERNS: [&str; 13] = [
    r"^(1[6-9][0-9]{2}|2[01][0-9]{2})(?:\.0+)?$",
    r"^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[t ][0-9:.+z-]*)?$",
    r"^([0-9]{4})/([0-9]{2})/([0-9]{2})$",
    r"^(?:fy|af|ef|exercice)? ?((?:19|20)[0-9]{2}) ?[-/] ?((?:19|20)[0-9]{2}|[0-9]{2})$",
    r"^((?:19|20)[0-9]{2}) ?[-/ ] ?(0?[1-9]|1[0-2])$",
    r"^[qt]([1-4])[ ,/-]{0,3}((?:19|20)[0-9]{2})$",
    r"^((?:19|20)[0-9]{2})[ ,/-]{0,3}[qt]([1-4])$",
    r"^(0?[1-9]|1[0-2])[-/]((?:19|20)[0-9]{2})$",
    r"^([a-z]{3,9})\.?[ ,-]{0,2}((?:19|20)[0-9]{2}|[0-9]{2})$",
    r"^((?:19|20)[0-9]{2})[ ,-]{0,2}([a-z]{3,9})\.?$",
    r"^([0-9]{1,2})[/.-]([0-9]{1,2})[/.-]((?:19|20)[0-9]{2})(?:[ t][0-9:.apm ]{0,14})?$",
    r"^[qt]([1-4])$",
    r"^([a-z]{3,9})\.?$",
];
static CELL_SET: LazyLock<RegexSet> = LazyLock::new(|| RegexSet::new(CELL_PATTERNS).unwrap());
static CELL_RE: LazyLock<[Regex; 13]> =
    LazyLock::new(|| CELL_PATTERNS.map(|pat| Regex::new(pat).unwrap()));

#[derive(Default)]
struct Tally {
    count: usize,
    ords: FxHashSet<i32>,
}

impl Tally {
    fn add(&mut self, ord: i32, count: usize) {
        self.count += count;
        self.ords.insert(ord);
    }
}

pub fn decide_period_format(entries: &[(&str, usize)]) -> Value {
    use Kind::*;
    let mut tally: [Tally; 8] = Default::default();
    let mut cells = 0usize;
    let mut day_first = false;
    let mut month_first = false;
    let mut mdy = FxHashSet::default();
    for &(value, count) in entries {
        cells += count;
        let text = fold(value);
        if text.is_empty() || text.len() > 40 {
            continue;
        }
        // All allowed readings are ASCII after folding.
        if text.as_bytes().iter().all(u8::is_ascii_digit) {
            if text.len() == 4 {
                let y = text.parse::<i32>().unwrap();
                if (1600..=2199).contains(&y) {
                    tally[Year as usize].add(y, count);
                }
            }
            continue;
        }
        for index in CELL_SET.matches(&text).iter() {
            let m = CELL_RE[index].captures(&text).unwrap();
            let (kind, ord) = match index {
                0 => (Year, num(&m, 1)),
                1 | 2 => {
                    let y = num(&m, 1);
                    if y < 1600 {
                        continue;
                    }
                    let Some(ord) = day(y, num(&m, 2), num(&m, 3)) else {
                        continue;
                    };
                    (Iso, ord)
                }
                3 => {
                    let y = num(&m, 1);
                    if !consecutive(y, &m[2]) {
                        continue;
                    }
                    (Fiscal, y)
                }
                4 => (Month, 12 * num(&m, 1) + num(&m, 2) - 1),
                5 => (Quarter, 4 * num(&m, 2) + num(&m, 1) - 1),
                6 => (Quarter, 4 * num(&m, 1) + num(&m, 2) - 1),
                7 => (Month, 12 * num(&m, 2) + num(&m, 1) - 1),
                8 => {
                    let Some(mo) = month_of(&m[1]) else { continue };
                    (Month, 12 * full_year(num(&m, 2)) + mo - 1)
                }
                9 => {
                    let Some(mo) = month_of(&m[2]) else { continue };
                    (Month, 12 * num(&m, 1) + mo - 1)
                }
                10 => {
                    let (a, b, y) = (num(&m, 1), num(&m, 2), num(&m, 3));
                    day_first |= a > 12 && count != 0;
                    month_first |= b > 12 && count != 0;
                    let date = &mut tally[Date as usize];
                    // The JS tally credits the spelling before checking if
                    // this particular day exists in the chosen calendar.
                    date.count += count;
                    if let Some(ord) = day(y, b, a) {
                        date.ords.insert(ord);
                    }
                    if let Some(ord) = day(y, a, b) {
                        mdy.insert(ord);
                    }
                    continue;
                }
                11 => (QuarterName, num(&m, 1)),
                12 => {
                    let Some(mo) = month_of(&m[1]) else { continue };
                    (MonthName, mo)
                }
                _ => unreachable!(),
            };
            tally[kind as usize].add(ord, count);
        }
    }

    if cells == 0 {
        return Value::Null;
    }
    let mut best = None;
    let mut parsed = 0;
    for kind in KINDS {
        let count = tally[kind as usize].count;
        if count > parsed {
            best = Some(kind);
            parsed = count;
        }
    }
    let Some(kind) = best else { return Value::Null };
    let mut ords = &tally[kind as usize].ords;
    if kind == Date {
        if day_first == month_first {
            return Value::Null;
        }
        if month_first {
            ords = &mdy;
        }
    }
    if ords.is_empty() {
        return Value::Null;
    }
    let mut result = json!({
        "format":kind.format(), "parsed":parsed, "cells":cells, "distinct":ords.len()
    });
    if matches!(kind, MonthName | QuarterName) {
        result["part"] = json!(kind.grain());
        return result;
    }
    if kind == Date {
        result["order"] = json!(if day_first { "dmy" } else { "mdy" });
    }
    result["grain"] = json!(kind.grain());
    result["min"] = json!(ords.iter().min());
    result["max"] = json!(ords.iter().max());
    result
}

// The original patterns use one-character lookarounds. Consume those
// boundary characters outside capture 1 to retain them in the label stem.
static NAME_RE: LazyLock<[Regex; 9]> = LazyLock::new(|| {
    [
    r"(?:^|[^0-9])(([0-9]{4})-([0-9]{2})-([0-9]{2})(?:t[0-9:.]*z?)?)(?:[^0-9]|$)",
    r"(?:^|[^a-z])(([a-z]{3,9})\.? ?[-/] ?([a-z]{3,9})\.? ?[-,]? ?((?:19|20)[0-9]{2}))(?:[^0-9]|$)",
    r"(?:^|[^a-z0-9])([qt]([1-4]) ?[-/,]? ?((?:19|20)[0-9]{2}))(?:[^0-9]|$)",
    r"(?:^|[^0-9])(((?:19|20)[0-9]{2}) ?[-/,]? ?[qt]([1-4]))(?:[^0-9a-z]|$)",
    r"(?:^|[^0-9])(((?:19|20)[0-9]{2}) ?[-/] ?((?:19|20)[0-9]{2}|[0-9]{2}))(?:[^0-9]|$)",
    r"(?:^|[^0-9])(((?:19|20)[0-9]{2}) ?[-/] ?(0[1-9]|1[0-2]))(?:[^0-9]|$)",
    r"(?:^|[^a-z])(([a-z]{3,9})\.?[ ,-]{0,2}((?:19|20)[0-9]{2}))(?:[^0-9]|$)",
    r"(?:^|[^0-9])(((?:19|20)[0-9]{2})[ ,-]{0,2}([a-z]{3,9}))(?:[^a-z]|$)",
    r"(?:^|[^0-9])(((?:19|20)[0-9]{2}))(?:[^0-9]|$)",
].map(|pat| Regex::new(pat).unwrap())
});

static UNDERSCORES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"_+").unwrap());
static STEM_SEP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ _/.:,()-]+").unwrap());

pub fn parse_period_name(label: &str) -> Value {
    let folded = fold(label);
    let text = UNDERSCORES.replace_all(&folded, " ");
    if text.is_empty()
        || text.encode_utf16().count() > 80
        || !text.as_bytes().iter().any(u8::is_ascii_digit)
    {
        return Value::Null;
    }
    for (index, re) in NAME_RE.iter().enumerate() {
        let Some(m) = re.captures(&text) else {
            continue;
        };
        let matched = m.get(1).unwrap();
        let rest = format!("{} {}", &text[..matched.start()], &text[matched.end()..]);
        let (kind, ord) = match index {
            0 => {
                let Some(n) = day(num(&m, 2), num(&m, 3), num(&m, 4)) else {
                    return Value::Null;
                };
                (Kind::Iso, n)
            }
            1 => {
                let starts = month_candidates(&m[2]);
                let ends = month_candidates(&m[3]);
                let Some(first) = starts
                    .into_iter()
                    .find(|&s| (s - 1) % 3 == 0 && ends.contains(&(s + 2)))
                else {
                    continue;
                };
                (Kind::Quarter, 4 * num(&m, 4) + (first - 1) / 3)
            }
            2 => (Kind::Quarter, 4 * num(&m, 3) + num(&m, 2) - 1),
            3 => (Kind::Quarter, 4 * num(&m, 2) + num(&m, 3) - 1),
            4 => {
                let y = num(&m, 2);
                if !consecutive(y, &m[3]) {
                    continue;
                }
                (Kind::Fiscal, y)
            }
            5 => (Kind::Month, 12 * num(&m, 2) + num(&m, 3) - 1),
            6 => {
                let Some(mo) = month_of(&m[2]) else { continue };
                (Kind::Month, 12 * num(&m, 3) + mo - 1)
            }
            7 => {
                let Some(mo) = month_of(&m[3]) else { continue };
                (Kind::Month, 12 * num(&m, 2) + mo - 1)
            }
            8 => {
                if re.is_match(&rest) {
                    return Value::Null;
                }
                (Kind::Year, num(&m, 2))
            }
            _ => unreachable!(),
        };
        let stem = STEM_SEP.replace_all(&rest, " ");
        return if kind == Kind::Iso {
            json!({"grain":kind.grain(), "ord":ord, "stem":stem.trim_matches(' ')})
        } else {
            json!({"format":kind.format(), "grain":kind.grain(), "ord":ord, "stem":stem.trim_matches(' ')})
        };
    }
    Value::Null
}
