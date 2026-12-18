//! Column-wide number format detection and parsing for bounded chart samples.
//! The guards and transformation order match services/charts/numberFormats.js.
use regex::Regex;
use serde_json::{json, Value};
use std::borrow::Cow;
use std::sync::LazyLock;

const SYMBOLS: &str = "$€£%";
const CODES: [&str; 4] = ["CAD", "USD", "cad", "usd"];
const MAX_LENGTH: usize = 64;
const SETTLED_GROUPS: usize = 5;

static PLAIN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]{1,2})?$").unwrap()
});
static COMMA: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[+-]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?$").unwrap()
});
static SPACE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[+-]?(?:[0-9]{1,3}(?: [0-9]{3})+|[0-9]+)(?:[.,][0-9]+)?$").unwrap()
});
static DECIMAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[+-]?[0-9]+(?:,[0-9]+)?$").unwrap());

// Return a borrowed slice in the common case, including ordinary spaces at
// either end. Other whitespace stays intact to match PostgreSQL btrim().
fn prepared(value: &str) -> Cow<'_, str> {
    if !value
        .as_bytes()
        .iter()
        .any(|b| matches!(b, b'\t' | b'\n' | b'\r' | 0xc2 | 0xe2))
    {
        return Cow::Borrowed(value.trim_matches(' '));
    }
    let mapped = |ch| match ch {
        '\u{a0}' | '\u{202f}' | '\u{2009}' | '\u{2007}' | '\t' | '\n' | '\r' => ' ',
        '\u{2212}' => '-',
        c => c,
    };
    let trimmed = value.trim_matches(|ch| mapped(ch) == ' ');
    if trimmed
        .as_bytes()
        .iter()
        .any(|b| matches!(b, b'\t' | b'\n' | b'\r' | 0xc2 | 0xe2))
    {
        Cow::Owned(trimmed.chars().map(mapped).collect())
    } else {
        Cow::Borrowed(trimmed)
    }
}

pub fn prep(value: &str) -> String {
    prepared(value).into_owned()
}

// Retain each input's allocation when normalization leaves the value
// unchanged. Only the "padded" flag is needed after this point.
pub fn prepare_in_place(s: &mut String) -> bool {
    let cleaned = prepared(s);
    if cleaned == s.as_str() {
        return false;
    }
    *s = cleaned.into_owned();
    true
}

fn mark(c: char) -> bool {
    matches!(
        c,
        '*' | '†'
            | '‡'
            | '§'
            | '¹'
            | '²'
            | '³'
            | '⁰'
            | '⁴'
            | '⁵'
            | '⁶'
            | '⁷'
            | '⁸'
            | '⁹'
            | 'E'
            | 'p'
            | 'r'
    )
}

fn trim(d: Cow<'_, str>) -> Cow<'_, str> {
    if !d.starts_with(' ') && !d.ends_with(' ') {
        return d;
    }
    match d {
        Cow::Borrowed(s) => Cow::Borrowed(s.trim_matches(' ')),
        Cow::Owned(s) => Cow::Owned(s.trim_matches(' ').to_owned()),
    }
}

fn strip<'a, 'b>(
    value: &'a str,
    marks: bool,
    symbols: &str,
    codes: impl Iterator<Item = &'b str>,
    paren: bool,
) -> Cow<'a, str> {
    let text = if marks {
        value.trim_end_matches(|c| c == ' ' || mark(c))
    } else {
        value
    };
    let mut d = Cow::Borrowed(text);
    if !symbols.is_empty() {
        if text
            .as_bytes()
            .iter()
            .any(|b| matches!(b, b'$' | b'%' | 0xc2 | 0xe2))
        {
            for sym in symbols.chars() {
                if d.contains(sym) {
                    d = Cow::Owned(d.replace(sym, ""));
                }
            }
        }
        d = trim(d);
    }
    // The publisher's codes are removed in a fixed order. After removing
    // one code a previously split second code may become contiguous.
    for code in codes {
        if d.contains(code) {
            d = Cow::Owned(d.replace(code, ""));
        }
        d = trim(d);
    }
    if paren && d.starts_with('(') && d.ends_with(')') {
        return Cow::Owned(format!("-{}", &d[1..d.len() - 1]));
    }
    d
}

pub fn strip_full(value: &str) -> Cow<'_, str> {
    let d = value.trim_end_matches(|c| c == ' ' || mark(c));
    if !d.starts_with(' ')
        && !d.starts_with('(')
        && !d
            .as_bytes()
            .iter()
            .any(|b| matches!(b, b'$' | b'%' | 0xc2 | 0xe2 | b'C' | b'U' | b'c' | b'u'))
    {
        return Cow::Borrowed(d);
    }
    strip(d, false, SYMBOLS, CODES.into_iter(), true)
}

fn unsigned(d: &str) -> &str {
    d.strip_prefix('+')
        .or_else(|| d.strip_prefix('-'))
        .unwrap_or(d)
}

fn digits(d: &str) -> bool {
    !d.is_empty() && d.as_bytes().iter().all(u8::is_ascii_digit)
}

#[derive(Clone, Copy)]
enum Format {
    Plain,
    Comma,
    Space,
    Decimal,
}

impl Format {
    fn name(self) -> &'static str {
        match self {
            Self::Plain => "plain",
            Self::Comma => "thousands_comma",
            Self::Space => "thousands_space",
            Self::Decimal => "decimal_comma",
        }
    }

    fn parse(self, d: &str) -> Option<f64> {
        // Only ASCII characters can match one of the four formats.
        if d.is_empty() || d.len() > MAX_LENGTH {
            return None;
        }
        let mut buffer = [0u8; MAX_LENGTH];
        let text = if digits(unsigned(d)) {
            d
        } else {
            match self {
                Self::Plain => {
                    if !PLAIN.is_match(d) {
                        return None;
                    }
                    d
                }
                _ => {
                    let (pattern, skip) = match self {
                        Self::Comma => (&*COMMA, b','),
                        Self::Space => (&*SPACE, b' '),
                        Self::Decimal => (&*DECIMAL, 0),
                        Self::Plain => unreachable!(),
                    };
                    if !pattern.is_match(d) {
                        return None;
                    }
                    let mut n = 0;
                    for b in d.bytes() {
                        if b == skip {
                            continue;
                        }
                        buffer[n] = if b == b',' { b'.' } else { b };
                        n += 1;
                    }
                    std::str::from_utf8(&buffer[..n]).ok()?
                }
            }
        };
        text.parse::<f64>().ok().filter(|n| n.is_finite())
    }
}

/// A decoded column rule can be borrowed and reused for every row.
#[derive(Clone, Copy)]
pub struct Rule<'a> {
    format: Format,
    marks: bool,
    paren: bool,
    symbols: &'a str,
    codes: &'a [Value],
}

impl<'a> Rule<'a> {
    pub fn read(rule: &'a Value) -> Option<Self> {
        let format = match rule["core"].as_str()? {
            "plain" => Format::Plain,
            "thousands_comma" => Format::Comma,
            "thousands_space" => Format::Space,
            "decimal_comma" => Format::Decimal,
            _ => return None,
        };
        Some(Self {
            format,
            marks: rule["marks"].as_bool().unwrap_or(false),
            paren: rule["paren"].as_bool().unwrap_or(false),
            symbols: rule["symbols"].as_str().unwrap_or(""),
            codes: rule["codes"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default(),
        })
    }

    pub fn parse_prepped(&self, value: &str) -> Option<f64> {
        if self.symbols.is_empty() && self.codes.is_empty() && !self.marks && !self.paren {
            return self.format.parse(value);
        }
        let d = strip(
            value,
            self.marks,
            self.symbols,
            self.codes.iter().filter_map(Value::as_str),
            self.paren,
        );
        self.format.parse(&d)
    }
}

pub fn detect_number_rule(entries: &[(&str, usize)]) -> Value {
    let mut values = Vec::with_capacity(entries.len());
    let mut cells = 0usize;
    let mut thousands = 0usize;
    let mut decimals = 0usize;
    let mut grouped = 0usize;
    let mut grouped_distinct = 0usize;
    let mut spaced = 0usize;
    let mut long_integers = 0usize;
    let mut short_distinct = 0usize;
    for &(value, count) in entries {
        let d = strip_full(value);
        cells += count;
        let bare = unsigned(&d);
        if digits(bare) {
            if bare.len() >= 4 {
                long_integers += count;
            } else {
                short_distinct += 1;
            }
        } else if bare.contains(' ') {
            if SPACE.is_match(&d) {
                spaced += count;
            }
        } else if let Some((left, right)) = bare.split_once(',') {
            if digits(left) && digits(right) {
                if right.len() != 3 || left.len() > 3 || left.starts_with('0') {
                    decimals += count;
                } else {
                    grouped += count;
                    grouped_distinct += 1;
                }
            } else if COMMA.is_match(&d) {
                // Two or more groups, or one group followed by a decimal dot.
                thousands += count;
            }
        }
        values.push((value, count, d));
    }
    if cells == 0 {
        return Value::Null;
    }

    let mut settled = None;
    let mut ambiguous = false;
    let format = if spaced > 0 && spaced >= thousands {
        Format::Space
    } else if thousands > 0 && thousands >= decimals {
        Format::Comma
    } else if decimals > 0 {
        Format::Decimal
    } else if grouped > 0 {
        ambiguous = grouped_distinct < SETTLED_GROUPS;
        if !ambiguous {
            settled = Some("groups");
        } else if long_integers == 0
            && short_distinct >= 2
            && grouped_distinct + short_distinct >= SETTLED_GROUPS
        {
            ambiguous = false;
            settled = Some("short_integers");
        }
        if long_integers > 0 {
            Format::Decimal
        } else {
            Format::Comma
        }
    } else {
        Format::Plain
    };

    let mut symbols = [false; 4];
    let mut codes = [false; 4];
    let mut paren = false;
    let mut marks = false;
    let mut parsed = 0usize;
    let mut distinct = 0usize;
    let mut integers = 0usize;
    let mut negatives = 0usize;
    let mut zeros = 0usize;
    let mut leading_zeros = 0usize;
    let mut with_percent = 0usize;
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    let mut width = None;
    for (value, count, d) in values {
        let Some(number) = format.parse(&d) else {
            continue;
        };
        parsed += count;
        distinct += 1;
        if value != d.as_ref() {
            for (i, sym) in SYMBOLS.chars().enumerate() {
                symbols[i] |= value.contains(sym);
            }
            for (i, code) in CODES.iter().enumerate() {
                codes[i] |= value.contains(*code);
            }
            if value.contains('%') {
                with_percent += count;
            }
            paren |= value.contains('(');
            let tail = value.trim_end_matches(crate::vocab::js_space);
            marks |= tail.chars().next_back().is_some_and(mark);
        }
        if number.fract() == 0.0 {
            integers += count;
        }
        if number < 0.0 {
            negatives += count;
        }
        if number == 0.0 {
            zeros += count;
        }
        let bare = unsigned(&d);
        if bare.len() >= 2 && bare.starts_with('0') && digits(bare) {
            leading_zeros += count;
        }
        if number < min {
            min = number;
        }
        if number > max {
            max = number;
        }
        let n = if digits(&d) { d.len() } else { 0 };
        width = Some(if width.is_none() || width == Some(n) {
            n
        } else {
            0
        });
    }
    if parsed == 0 {
        return Value::Null;
    }

    let symbols: String = SYMBOLS
        .chars()
        .zip(symbols)
        .filter_map(|(c, yes)| yes.then_some(c))
        .collect();
    let codes: Vec<_> = CODES
        .into_iter()
        .zip(codes)
        .filter_map(|(code, yes)| yes.then_some(code))
        .collect();
    let currency = symbols.chars().any(|c| c != '%') || !codes.is_empty();
    let mut rule =
        json!({"core": format.name(), "symbols": symbols, "codes": codes, "paren": paren});
    if marks {
        rule["marks"] = Value::Bool(true);
    }
    let share = |n: usize| n as f64 / parsed as f64;
    json!({
        "rule": rule, "parsed": parsed, "cells": cells, "distinct": distinct,
        "ambiguous": ambiguous, "settled": settled, "percent": share(with_percent) >= 0.2,
        "currency": currency, "integerShare": share(integers), "negativeShare": share(negatives),
        "zeroShare": share(zeros), "leadingZeroShare": share(leading_zeros),
        "fixedWidth": width.filter(|&n| n != 0), "min": min, "max": max
    })
}
