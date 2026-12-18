//! Column statistics for the bounded chart sample. The order in which distinct
//! values occur matters for the samples, missing markers and label lists.
use std::{borrow::Cow, cmp::Ordering, hash::BuildHasherDefault, sync::LazyLock};

use indexmap::IndexMap;
use regex::Regex;
use rustc_hash::{FxHashMap, FxHashSet, FxHasher};
use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::numbers::{detect_number_rule, Rule};
use crate::periods::decide_period_format;
use crate::tokens::{
    band_of, bands_overlap, clean_label, is_aggregate_label, is_all_label, is_footnote_label,
    is_garbled, is_measure_label, is_missing_token, is_national_label, is_province_name,
    is_region_label, is_total_label, label_kind,
};
use crate::vocab::{js_regex, js_space as space};

const TEXT_CUT: usize = 120;
const MAX_DISTINCT: usize = 5000;
const TOP_VALUES: usize = 30;
const LABEL_READ_MAX: usize = 2000;
type Entry<'a> = (&'a str, usize);

macro_rules! pattern {
    ($name:ident, $source:literal) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| js_regex($source));
    };
}

pattern!(CODE_LABEL, r"^[A-Z0-9][A-Z0-9.]{0,9} ?[-–—:] ?\p{L}{3}");
pattern!(URL, r"(?i)^https?://\S+$");
pattern!(
    SHAPE_TEXT,
    r#"(?i)^\s*(?:SRID=[0-9]+;\s*)?(?:MULTI)?(?:POINT|LINESTRING|POLYGON|GEOMETRYCOLLECTION)\s*(?:ZM|Z|M)?\s*(?:\(|EMPTY)|^\s*\{\s*"type"\s*:\s*"(?:Multi)?(?:Point|LineString|Polygon)""#
);
pattern!(EMAIL, r"^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$");
pattern!(POSTAL, r"^[A-Za-z][0-9][A-Za-z] ?[0-9][A-Za-z][0-9]$");
pattern!(
    PHONE,
    r"(?i)^(?:\+?1[ .-]?)?(?:\([0-9]{3}\) ?|[0-9]{3}[ .-])[0-9]{3}[ .-][0-9]{4}(?: ?(?:x|ext\.?|poste) ?[0-9]{1,6})?$"
);
pattern!(LETTER, r"\p{L}");
pattern!(SHORT_WORD, r"^\p{L}{1,3}$");
pattern!(ACCENT, r"(?i)[àâäçéèêëîïôöùûüÿœæ]");
pattern!(
    FRENCH,
    r"(?i)(?:^|[\s'’(/-])(?:de|du|des|la|le|les|et|ou|pour|par|sur|avec|sans|aux|une|dans|année|annee|trimestre|mois|titre|nom|numéro|numero|société|societe|groupe|nombre|montant|données|donnees|autres?|aucune?|inconnue?|oui|non)(?:$|[\s'’)/,.-])"
);
pattern!(
    ENGLISH,
    r"(?i)(?:^|[\s(/-])(?:of|and|the|for|with|by|to|in|or|year|quarter|month|title|name|number|company|group|amount|data|others?|none|unknown|yes|no)(?:$|[\s)/,.-])"
);
pattern!(
    UNIT,
    r"(?i)^(?:[$€£%]|cad|usd|dollars?|percent|pourcentage|number|nombre|count|ratio|rate|taux|index|indice|kg|g|mg|µg|t|tonnes?|lbs?|km|m|cm|mm|ha|hectares?|acres?|l|litres?|ml|m3|m2|km2|kwh|mwh|gwh|gj|tj|pj|kj|kcal|°c|hours?|heures?|days?|jours?|persons?|personnes?|units?|unités?|thousands?|millions?|billions?|milliers?|milliards?)$"
);
pattern!(BOUND, r"^[<>≤≥~]=?\s*[0-9][0-9.,]*\*?$");
pattern!(SLUG, r"^[a-z0-9]+(?:[-_][a-z0-9]+)+$");
pattern!(
    SENTINEL,
    r"^(?:9{3,}(?:\.9+)?|-9{1,4}(?:\.0+)?|-9{3,}(?:\.9+)?)$"
);
pattern!(
    DERIVED_LINE,
    r"(?i)^(?:net|gross|taxable|revenus? nets?|revenus? imposables?|revenus? bruts?|montants? nets?|pertes? nettes?|b[ée]n[ée]fices? nets?|gains? (?:en capital )?imposables?|imp[oô]ts? (?:f[ée]d[ée]ral |provincial )?nets?)(?:$|[^\p{L}])"
);
pattern!(DATED, r"(?:^|[^0-9])(?:1[89]|20)[0-9]{2}(?:[^0-9]|$)");

pub fn unit_token(v: &str) -> bool {
    UNIT.is_match(v)
}
pub fn has_french_words(v: &str) -> bool {
    FRENCH.is_match(v)
}
pub fn has_english_words(v: &str) -> bool {
    ENGLISH.is_match(v)
}
pub fn has_accent(v: &str) -> bool {
    !v.is_ascii() && ACCENT.is_match(v)
}

fn utf16_len(v: &str) -> usize {
    if v.is_ascii() {
        v.len()
    } else {
        v.encode_utf16().count()
    }
}

fn prefix(v: &str, limit: usize) -> &str {
    if v.len() <= limit {
        return v;
    }
    if v.is_ascii() {
        return &v[..limit];
    }
    let mut units = 0;
    for (i, c) in v.char_indices() {
        units += c.len_utf16();
        if units > limit {
            // A high surrogate alone cannot be represented in UTF-8. Pass
            // the full scalar if the boundary falls in the middle. The JS
            // bridge applies the final String.slice for this case only.
            let end = if units - c.len_utf16() < limit {
                i + c.len_utf8()
            } else {
                i
            };
            return &v[..end];
        }
    }
    v
}

fn by_frequency(a: &Entry<'_>, b: &Entry<'_>) -> Ordering {
    b.1.cmp(&a.1).then_with(|| {
        if a.0.is_ascii() && b.0.is_ascii() {
            a.0.cmp(b.0)
        } else {
            a.0.encode_utf16().cmp(b.0.encode_utf16())
        }
    })
}

fn fold(v: &str) -> Cow<'_, str> {
    if v.is_ascii() {
        let mut previous_space = false;
        let mut upper = false;
        let mut normalize = false;
        for &b in v.as_bytes() {
            if (b == b' ' && previous_space) || (b'\t'..=b'\r').contains(&b) {
                normalize = true;
                break;
            }
            previous_space = b == b' ';
            upper |= b.is_ascii_uppercase();
        }
        if !normalize {
            return if upper {
                Cow::Owned(v.to_ascii_lowercase())
            } else {
                Cow::Borrowed(v)
            };
        }
    }
    let mut s = String::with_capacity(v.len());
    let mut previous_space = false;
    for c in v.chars() {
        if space(c) {
            if !previous_space {
                s.push(' ');
            }
            previous_space = true;
        } else {
            s.push(c);
            previous_space = false;
        }
    }
    Cow::Owned(s.to_lowercase())
}

// The overflow counter hashes JavaScript UTF-16 code units, including both
// halves of a non-BMP character, using the same wrapping 32-bit arithmetic.
fn hash32(s: &str) -> u32 {
    s.encode_utf16()
        .fold(0x811c9dc5, |h, c| (h ^ c as u32).wrapping_mul(0x01000193))
}

fn estimate_distinct(
    distinct: usize,
    once: usize,
    twice: usize,
    complete: bool,
    scale: f64,
) -> usize {
    if complete || once == 0 {
        return distinct;
    }
    let extra = if twice > 0 {
        (once * once) as f64 / (2 * twice) as f64
    } else {
        (once * (once - 1)) as f64 / 2.0
    };
    let chao = (distinct as f64 + extra).round() as usize;
    chao.min(distinct.max((distinct as f64 * scale).round() as usize))
}

fn iso_prefix(s: &str) -> Option<(i32, i32, i32)> {
    let bytes = s.as_bytes();
    if bytes.len() < 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let read = |digits: &[u8]| {
        digits.iter().try_fold(0, |n, &b| {
            if b.is_ascii_digit() {
                Some(10 * n + i32::from(b - b'0'))
            } else {
                None
            }
        })
    };
    Some((
        read(&bytes[..4])?,
        read(&bytes[5..7])?,
        read(&bytes[8..10])?,
    ))
}

// Day ordinal with Date.UTC's overflow rules and two-digit year mapping.
// Only differences between ordinals are used here.
fn day_ord(year: i32, month: i32, day: i32) -> i32 {
    let year = if year < 100 { 1900 + year } else { year };
    let y = year + (month - 3).div_euclid(12);
    let m = (month - 3).rem_euclid(12);
    365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + day
}

fn swapped_day_month(real: &[Entry<'_>]) -> bool {
    let (mut low, mut high) = (i32::MAX, i32::MIN);
    let mut sure = 0;
    let mut unsure = Vec::new();
    let mut total = 0;
    for &(value, count) in real {
        let Some((y, m, d)) = iso_prefix(value) else {
            continue;
        };
        if !matches!(value.as_bytes().get(10), None | Some(b' ' | b't' | b'T')) {
            continue;
        }
        let ord = day_ord(y, m, d);
        if d > 12 {
            sure += count;
            low = low.min(ord);
            high = high.max(ord);
        } else if d != m {
            unsure.push((ord, day_ord(y, d, m), count));
            total += count;
        }
    }
    if sure < 20 || total < 20 {
        return false;
    }
    let range = (low - 31)..=(high + 31);
    let mut outside = 0;
    let mut inside = 0;
    for (ord, swapped, count) in unsure {
        if !range.contains(&ord) {
            outside += count;
        }
        if range.contains(&swapped) {
            inside += count;
        }
    }
    outside as f64 >= total as f64 * 0.3 && inside as f64 >= total as f64 * 0.95
}

fn finite_number(v: &str) -> Option<f64> {
    if v.is_empty() {
        return Some(0.0);
    }
    let radix = match v.get(..2) {
        Some("0x" | "0X") => 16,
        Some("0b" | "0B") => 2,
        Some("0o" | "0O") => 8,
        _ => 0,
    };
    let value = if radix == 0 {
        v.parse::<f64>().ok()?
    } else {
        if v.len() == 2 {
            return None;
        }
        v[2..].chars().try_fold(0.0, |number, c| {
            c.to_digit(radix)
                .map(|digit| number * f64::from(radix) + f64::from(digit))
        })?
    };
    value.is_finite().then_some(value)
}

fn sentinel_values<'a>(real: &[Entry<'a>]) -> FxHashSet<&'a str> {
    let is_sentinel = |v: &str| (v.starts_with('9') || v.starts_with("-9")) && SENTINEL.is_match(v);
    let mut out = FxHashSet::default();
    let candidates: Vec<_> = real
        .iter()
        .filter(|(v, n)| *n >= 2 && is_sentinel(v))
        .collect();
    if candidates.is_empty() {
        return out;
    }
    let mut others = Vec::new();
    let mut negative = false;
    for &(v, _) in real {
        if is_sentinel(v) {
            continue;
        }
        let stripped: String = v
            .chars()
            .filter(|&c| !space(c) && !matches!(c, ',' | '$' | '%'))
            .collect();
        if let Some(number) = finite_number(&stripped) {
            negative |= number < 0.0;
            others.push(number.abs());
        }
    }
    if others.len() < 5 {
        return out;
    }
    let index = ((others.len() as f64 * 0.95).floor() as usize).min(others.len() - 1);
    let high = *others.select_nth_unstable_by(index, f64::total_cmp).1;
    for &(v, _) in candidates {
        let x = v.parse::<f64>().unwrap_or(f64::NAN);
        if (x > 0.0 && high > 0.0 && x >= high * 10.0) || (x < 0.0 && !negative) {
            out.insert(v);
        }
    }
    out
}

fn placeholder_dates<'a>(real: &[Entry<'a>]) -> FxHashSet<&'a str> {
    let known = |v: &str| {
        matches!(
            v.get(..10),
            Some(
                "1900-01-01"
                    | "1899-12-30"
                    | "1899-12-31"
                    | "1901-01-01"
                    | "1970-01-01"
                    | "1800-01-01"
                    | "9999-12-31"
                    | "2999-12-31"
                    | "2099-12-31"
                    | "3000-01-01"
            )
        )
    };
    let mut out = FxHashSet::default();
    let candidates: Vec<_> = real.iter().filter(|(v, n)| *n >= 2 && known(v)).collect();
    if candidates.is_empty() {
        return out;
    }
    let mut dated = 0;
    let (mut low, mut high) = (i32::MAX, i32::MIN);
    for &(v, _) in real {
        if known(v) {
            continue;
        }
        if let Some((year, _, _)) = iso_prefix(v) {
            low = low.min(year);
            high = high.max(year);
            dated += 1;
        }
    }
    if dated >= 5 {
        for &(v, _) in candidates {
            let year = v[..4].parse::<i32>().unwrap();
            if year <= low - 20 || year >= high + 20 {
                out.insert(v);
            }
        }
    }
    out
}

#[derive(Default, Serialize)]
struct Labels {
    distinct: usize,
    place: usize,
    sex: usize,
    age: usize,
    national: usize,
    province: usize,
    region: usize,
    others: usize,
    measure: usize,
    dated: usize,
    dated_cells: usize,
    cells: usize,
    garbled: usize,
    total_cells: usize,
    totals: Vec<String>,
    alls: Vec<String>,
    lists: usize,
    overlapping_bands: bool,
    derived: usize,
}

// Label evidence is gathered before removing numeric sentinels and dates.
fn label_reading(real: &[Entry<'_>]) -> Labels {
    let mut out = Labels::default();
    let mut bands = Vec::new();
    let mut named = 0;
    for &(v, count) in real {
        out.distinct += 1;
        out.cells += count;
        let kind = label_kind(v);
        match kind {
            Some("place") => out.place += 1,
            Some("sex") => out.sex += 1,
            Some("age") => out.age += 1,
            _ => {}
        }
        let total = is_total_label(v);
        if is_national_label(v) {
            out.national += 1;
        } else if is_province_name(v) {
            out.province += 1;
        } else if is_region_label(v) {
            out.region += 1;
        } else if kind.is_none() && !total {
            out.others += 1;
        }
        if is_measure_label(v) {
            out.measure += 1;
        }
        if DATED.is_match(v) {
            out.dated += 1;
            out.dated_cells += count;
        }
        if is_garbled(v) {
            out.garbled += 1;
        }
        if v.split_once(';')
            .is_some_and(|(_, suffix)| suffix.chars().any(|c| !space(c)))
        {
            out.lists += 1;
        }
        if DERIVED_LINE.is_match(v) {
            out.derived += 1;
        }
        if total || is_aggregate_label(v) {
            out.total_cells += count;
            if out.totals.len() < 20 {
                out.totals.push(v.to_lowercase());
            }
        } else if is_all_label(v) {
            if out.alls.len() < 20 {
                out.alls.push(v.to_lowercase());
            }
        } else {
            named += 1;
            if bands.len() < 300 {
                if let Some(band) = band_of(v) {
                    bands.push(band);
                }
            }
        }
    }
    out.overlapping_bands =
        bands.len() >= 2 && bands.len() as f64 >= named as f64 * 0.6 && bands_overlap(&bands);
    out
}

fn add_token(tokens: &mut Map<String, Value>, v: &str, count: usize) {
    let n = tokens.entry(v.to_lowercase()).or_insert(Value::Null);
    *n = Value::from(n.as_u64().unwrap_or(0) + count as u64);
}

#[derive(Default, Serialize)]
struct Missing<'a> {
    cells: usize,
    tokens: Map<String, Value>,
    sentinels: Vec<f64>,
    dates: Vec<&'a str>,
}

#[derive(Default, Serialize)]
struct Other<'a> {
    cells: usize,
    distinct: usize,
    longest: usize,
    short: Map<String, Value>,
    recurring: Map<String, Value>,
    examples: Vec<&'a str>,
    echoes: usize,
}

fn other_values<'a>(real: &[Entry<'a>], id: &str, label: &str, number: &Value) -> Other<'a> {
    let mut out = Other::default();
    // Reparse under the chosen column rule. The detection pass is more
    // permissive about which symbols and currency codes it may discard.
    let Some(rule) = number.get("rule").and_then(Rule::read) else {
        return out;
    };
    let names = [id.to_lowercase(), label.to_lowercase()];
    for &(v, count) in real {
        if rule.parse_prepped(v).is_some() {
            continue;
        }
        if names.contains(&v.to_lowercase()) {
            out.echoes += count;
            continue;
        }
        let length = utf16_len(v);
        out.cells += count;
        out.distinct += 1;
        out.longest = out.longest.max(length);
        if length <= 3 && count >= 2 && SHORT_WORD.is_match(v) {
            add_token(&mut out.short, v, count);
        }
        if count >= 2
            && length <= 40
            && (!v.bytes().any(|x| x.is_ascii_digit()) || BOUND.is_match(v))
        {
            add_token(&mut out.recurring, v, count);
        }
        if out.examples.len() < 5 {
            out.examples.push(prefix(v, 40));
        }
    }
    out
}

#[derive(Default, Serialize)]
struct Patterns {
    code_label: usize,
    url: usize,
    email: usize,
    postal: usize,
    phone: usize,
    letters: usize,
    digits: usize,
    spaces: usize,
    upper: usize,
    french: usize,
    english: usize,
    accents: usize,
    unit: usize,
    cut: usize,
    footnote: usize,
    slug: usize,
    shapes: usize,
}

impl Patterns {
    fn read(&mut self, v: &str, count: usize, length: usize) {
        let ascii = v.is_ascii();
        let letters = if ascii {
            v.bytes().any(|x| x.is_ascii_alphabetic())
        } else {
            LETTER.is_match(v)
        };
        let digits = v.bytes().any(|x| x.is_ascii_digit());
        if length >= TEXT_CUT {
            self.cut += count;
        }
        if (v.contains('-') || v.contains('_')) && SLUG.is_match(v) {
            self.slug += count;
        }
        if digits {
            self.digits += count;
        }
        if v.contains(' ') {
            self.spaces += count;
        }
        if letters {
            self.letters += count;
            let upper = if ascii {
                !v.bytes().any(|x| x.is_ascii_lowercase())
            } else {
                v.to_uppercase() == v
            };
            if upper {
                self.upper += count;
            }
            if CODE_LABEL.is_match(v) {
                self.code_label += count;
            }
            if SHAPE_TEXT.is_match(v) {
                self.shapes += count;
            }
            if !ascii && has_accent(v) {
                self.accents += count;
            }
            if has_french_words(v) {
                self.french += count;
            }
            if has_english_words(v) {
                self.english += count;
            }
            if unit_token(v) {
                self.unit += count;
            }
        } else if matches!(v, "$" | "€" | "£" | "%") {
            self.unit += count;
        }
        if letters && URL.is_match(v) {
            self.url += count;
        } else if v.contains('@') && EMAIL.is_match(v) {
            self.email += count;
        } else if (6..=7).contains(&length) && POSTAL.is_match(v) {
            self.postal += count;
        } else if digits && length >= 12 && PHONE.is_match(v) {
            self.phone += count;
        }
        if (letters || !ascii) && is_footnote_label(v) {
            self.footnote += count;
        }
    }

    fn finish(&self, filled: usize, overflow: usize) -> Value {
        let mut stats = json!(self);
        if overflow > 0 && filled > overflow {
            let scale = filled as f64 / (filled - overflow) as f64;
            for n in stats.as_object_mut().unwrap().values_mut() {
                *n = Value::from((n.as_u64().unwrap_or(0) as f64 * scale).round() as u64);
            }
        }
        stats
    }
}

fn fill_down(
    values: &[String],
    skip: &[bool],
    filled: usize,
    distinct: usize,
    complete: bool,
) -> (bool, bool) {
    if !complete || filled < 3 {
        return (false, false);
    }
    let mut positions = (0..values.len()).filter(|&i| !skip[i] && !values[i].is_empty());
    let Some(first) = positions.next() else {
        return (false, false);
    };
    let last = positions.next_back().unwrap_or(first);
    let mut span = 0;
    let mut interior = 0;
    for i in first..=last {
        if skip[i] {
            continue;
        }
        span += 1;
        if values[i].is_empty() {
            interior += 1;
        }
    }
    let gaps = interior as f64;
    let span = span as f64;
    let distinct = distinct as f64;
    let filled = filled as f64;
    let normal =
        gaps >= 1.0 && gaps >= span * 0.05 && gaps <= span * 0.6 && distinct >= filled * 0.8;
    let sparse = !normal && gaps >= span * 0.6 && distinct >= filled * 0.95;
    (normal, sparse)
}

fn number_stats(num: &Value) -> Value {
    if num.is_null() {
        return Value::Null;
    }
    json!({
        "rule": num["rule"], "parsed": num["parsed"], "distinct": num["distinct"],
        "ambiguous": num["ambiguous"], "settled": num["settled"], "percent": num["percent"],
        "currency": num["currency"], "integer_share": num["integerShare"],
        "negative_share": num["negativeShare"], "zero_share": num["zeroShare"],
        "leading_zero_share": num["leadingZeroShare"], "fixed_width": num["fixedWidth"],
        "min": num["min"], "max": num["max"]
    })
}

pub fn profile_column(
    column: &Value,
    values: &[String],
    changed: &[bool],
    complete: bool,
    skip: &[bool],
    scale: f64,
) -> Value {
    let cells = values.len();
    let mut counts: IndexMap<&str, usize, BuildHasherDefault<FxHasher>> =
        IndexMap::with_capacity_and_hasher(cells.min(MAX_DISTINCT), Default::default());
    let mut beyond = FxHashMap::<u32, usize>::default();
    let (mut blank, mut padded, mut overflow) = (0usize, 0usize, 0usize);
    for (v, &was_changed) in values.iter().zip(changed) {
        if v.is_empty() {
            blank += 1;
            continue;
        }
        if was_changed {
            padded += 1;
        }
        let key = v.as_str();
        if counts.len() < MAX_DISTINCT {
            *counts.entry(key).or_default() += 1;
        } else if let Some(n) = counts.get_mut(key) {
            *n += 1;
        } else {
            overflow += 1;
            *beyond.entry(hash32(&fold(v))).or_default() += 1;
        }
    }
    let filled = cells - blank;
    let counted = filled - overflow;
    let mut folded = FxHashMap::default();
    folded.reserve(counts.len());
    let mut missing = Missing::default();
    let mut real = Vec::with_capacity(counts.len());
    let mut lengths = Vec::with_capacity(counts.len());
    let mut length_sum = 0;
    let mut patterns = Patterns::default();
    for (&v, &n) in &counts {
        *folded.entry(fold(v)).or_insert(0usize) += n;
        if is_missing_token(v) {
            missing.cells += n;
            add_token(&mut missing.tokens, v, n);
        } else {
            real.push((v, n));
        }
        let length = utf16_len(v);
        length_sum += length * n;
        lengths.push((length, n));
        patterns.read(v, n, length);
    }

    let distinct = folded.len() + beyond.len();
    let (mut once, mut twice) = (0, 0);
    for &count in folded.values().chain(beyond.values()) {
        if count == 1 {
            once += 1;
        } else if count == 2 {
            twice += 1;
        }
    }
    let labels = (1..=LABEL_READ_MAX)
        .contains(&counts.len())
        .then(|| label_reading(&real));
    let sentinels = sentinel_values(&real);
    if !sentinels.is_empty() {
        real.retain(|&(v, n)| {
            if !sentinels.contains(v) {
                return true;
            }
            missing.cells += n;
            add_token(&mut missing.tokens, v, n);
            missing.sentinels.push(v.parse::<f64>().unwrap());
            false
        });
    }
    let placeholders = placeholder_dates(&real);
    if !placeholders.is_empty() {
        real.retain(|&(v, n)| {
            if !placeholders.contains(v) {
                return true;
            }
            missing.cells += n;
            let date = &v[..10];
            if !missing.dates.contains(&date) {
                missing.dates.push(date);
            }
            false
        });
    }
    let real_cells = counted - missing.cells;
    let (fill, sparse) = fill_down(values, skip, filled, distinct, complete);
    let number = detect_number_rule(&real);
    let period = decide_period_format(&real);
    let swapped = swapped_day_month(&real);
    let id = column["id"].as_str().unwrap_or("");
    let label = clean_label(
        column["original_label"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(id),
    );
    let other = other_values(&real, id, &label, &number);

    lengths.sort_unstable_by_key(|&(length, _)| length);
    let (mut p90, mut passed) = (0, 0);
    for (length, count) in lengths {
        p90 = length;
        passed += count;
        if passed as f64 >= counted as f64 * 0.9 {
            break;
        }
    }
    let mut ranked: Vec<_> = counts.iter().map(|(&v, &n)| (v, n)).collect();
    if ranked.len() > TOP_VALUES {
        ranked.select_nth_unstable_by(TOP_VALUES, by_frequency);
        ranked.truncate(TOP_VALUES);
    }
    ranked.sort_unstable_by(by_frequency);
    let top: Vec<_> = ranked
        .iter()
        .map(|&(v, n)| json!({"v":prefix(v,80), "n":n}))
        .collect();
    let avg = if counted > 0 {
        length_sum as f64 / counted as f64
    } else {
        0.0
    };

    let mut out = json!({
        "id": id,
        "label": label,
        "type": column["type"],
        "cast_failed": column["cast_failed"].as_bool() == Some(true),
        "cells": cells, "blank": blank, "filled": filled, "padded": padded,
        "distinct": distinct,
        "exact_distinct": overflow == 0,
        "est_distinct": estimate_distinct(distinct, once, twice, complete, scale),
        "spellings": counts.len() - folded.len(),
        "top": top,
        "length": { "avg": avg, "p90": p90 },
        "missing": missing,
        "real_cells": real_cells,
        "number": number_stats(&number),
        "other": other,
        "period": period,
        "patterns": patterns.finish(filled, overflow),
        "labels": labels,
        "fill_down": fill
    });
    if sparse {
        out["sparse_fill_down"] = Value::Bool(true);
    }
    if swapped {
        out["swapped_days"] = Value::Bool(true);
    }
    out["sequence"] = Value::Null;
    out
}

pub fn sequence_of(ids: &[i64], numbers: &[f64], stat: &Value) -> Value {
    if stat["number"].is_null() || stat["number"]["integer_share"].as_f64().unwrap_or(0.0) < 0.99 {
        return Value::Null;
    }
    let mut offset = None;
    let mut previous = None;
    let (mut matches, mut read, mut rising) = (0usize, 0usize, 0usize);
    for (&id, &x) in ids.iter().zip(numbers) {
        if x.is_nan() {
            continue;
        }
        read += 1;
        let delta = x - id as f64;
        if delta == *offset.get_or_insert(delta) {
            matches += 1;
        }
        if previous.is_some_and(|v| x > v) {
            rising += 1;
        }
        previous = Some(x);
    }
    if read == 0 {
        return Value::Null;
    }
    let rising_share = if read > 1 {
        rising as f64 / (read - 1) as f64
    } else {
        0.0
    };
    json!({ "row_number_share": matches as f64 / read as f64, "rising_share": rising_share, "offset": offset })
}
