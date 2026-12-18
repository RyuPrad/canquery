//! Relationships between columns in the bounded sample.
//!
//! The JS profiler's insertion order matters for ties, pairs and the first
//! incomplete years. Keep that order where it is observable. Row-level passes
//! use typed slices, with NaN for a cell that did not parse as a number.

use crate::columns::{has_accent, has_english_words, has_french_words};
use crate::periods::{parse_part, parse_period_name};
use chrono::{Datelike, Duration, NaiveDate};
use indexmap::IndexMap;
use rustc_hash::{FxHashMap, FxHashSet, FxHasher};
use serde_json::{json, Value};
use std::cell::OnceCell;
use std::hash::BuildHasherDefault;

type Ordered<K, V> = IndexMap<K, V, BuildHasherDefault<FxHasher>>;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.0)
}

fn yes(v: &Value) -> bool {
    v.as_bool().unwrap_or(false)
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

pub fn numeric_like(stat: &Value) -> bool {
    let number = &stat["number"];
    let real = num(&stat["real_cells"]);
    !number.is_null()
        && (matches!(text(&stat["type"]), "INTEGER" | "NUMERIC")
            || (num(&number["parsed"]) >= 5.0
                && real > 0.0
                && num(&number["parsed"]) / real >= 0.9))
}

// Equality by raw or case-folded text. Code zero always means a blank cell.
// A different spelling of a known value only needs lowercasing once.
struct Codes {
    ids: Vec<usize>,
    slots: usize,
}

fn codes(values: &[String], fold: bool) -> Codes {
    let mut exact = FxHashMap::<&str, usize>::default();
    let mut folded = FxHashMap::<String, usize>::default();
    let mut slots = 1;
    let mut ids = Vec::with_capacity(values.len());
    for value in values {
        if value.is_empty() {
            ids.push(0);
        } else {
            let code = exact.entry(value.as_str()).or_insert_with(|| {
                let mut next = || {
                    let n = slots;
                    slots += 1;
                    n
                };
                if fold {
                    *folded.entry(value.to_lowercase()).or_insert_with(next)
                } else {
                    next()
                }
            });
            ids.push(*code);
        }
    }
    Codes { ids, slots }
}

struct Column<'a> {
    index: usize,
    id: &'a str,
    stat: &'a Value,
    name: &'a Value,
    period_name: Value,
    values: &'a [String],
    numbers: &'a [f64],
    filled: f64,
    distinct: f64,
    real: f64,
    numeric: bool,
    date: bool,
    category: bool,
    exact: OnceCell<Codes>,
    folded: OnceCell<Codes>,
}

impl<'a> Column<'a> {
    fn new(
        index: usize,
        stat: &'a Value,
        name: &'a Value,
        values: &'a [String],
        numbers: &'a [f64],
    ) -> Self {
        let numeric = numeric_like(stat);
        let date = matches!(text(&stat["type"]), "DATE" | "TIMESTAMPTZ");
        let filled = num(&stat["filled"]);
        let distinct = num(&stat["distinct"]);
        let category = !numeric
            && !date
            && (2.0..=200.0).contains(&distinct)
            && filled > 0.0
            && distinct / filled <= 0.5;
        Self {
            index,
            stat,
            name,
            values,
            numbers,
            numeric,
            date,
            category,
            filled,
            distinct,
            id: text(&stat["id"]),
            period_name: parse_period_name(text(&stat["label"])),
            real: num(&stat["real_cells"]),
            exact: OnceCell::new(),
            folded: OnceCell::new(),
        }
    }

    fn raw_keys(&self) -> &Codes {
        self.exact.get_or_init(|| codes(self.values, false))
    }

    fn keys(&self) -> &Codes {
        self.folded.get_or_init(|| codes(self.values, true))
    }

    fn number(&self) -> &Value {
        &self.stat["number"]
    }

    fn naming(&self) -> bool {
        yes(&self.name["measureName"])
            || yes(&self.name["measureNameWeak"])
            || yes(&self.name["unit"])
    }

    fn language(&self) -> Option<bool> {
        let en = yes(&self.name["english"]);
        (en != yes(&self.name["french"])).then_some(en)
    }

    fn french_bias(&self) -> f64 {
        let p = &self.stat["patterns"];
        let name = format!(" {} ", text(&self.name["normal"]));
        let share = |count: f64| {
            if self.filled == 0.0 {
                0.0
            } else {
                (count / self.filled * 4.0).min(2.0)
            }
        };
        let french = if yes(&self.name["french"]) { 2.0 } else { 0.0 }
            + if has_french_words(&name) || has_accent(text(&self.stat["label"])) {
                1.0
            } else {
                0.0
            }
            + share(num(&p["french"]) + num(&p["accents"]));
        let english = if yes(&self.name["english"]) { 2.0 } else { 0.0 }
            + if has_english_words(&name) { 1.0 } else { 0.0 }
            + share(num(&p["english"]));
        french - english
    }

    fn code_side(&self) -> bool {
        let p = &self.stat["patterns"];
        let avg = num(&self.stat["length"]["avg"]);
        num(&p["spaces"]) <= self.filled * 0.05
            && ((avg <= 10.0
                && (num(&p["digits"]) >= self.filled * 0.5
                    || num(&p["upper"]) >= self.filled * 0.8
                    || avg <= 3.0))
                || (avg <= 16.0 && num(&p["slug"]) >= self.filled * 0.3))
    }
}

fn describe_pair(a: &Column<'_>, b: &Column<'_>, duplicate: bool) -> Value {
    let mut kind = if duplicate { "duplicate" } else { "equivalent" };
    let (mut en, mut fr, mut code) = (None, None, None);
    if a.language().is_some() && b.language().is_some() && a.language() != b.language() {
        let (e, f) = if a.language() == Some(true) {
            (a.id, b.id)
        } else {
            (b.id, a.id)
        };
        en = Some(e);
        fr = Some(f);
        if !duplicate {
            kind = "language";
        }
    } else if !duplicate && a.code_side() != b.code_side() {
        code = Some(if a.code_side() { a.id } else { b.id });
        kind = "code_label";
    } else {
        let bias = a.french_bias() - b.french_bias();
        if bias.abs() >= 1.0 {
            let (e, f) = if bias > 0.0 {
                (b.id, a.id)
            } else {
                (a.id, b.id)
            };
            en = Some(e);
            fr = Some(f);
            if !duplicate {
                kind = "language";
            }
        }
    }
    json!({"a": a.id, "b": b.id, "kind": kind, "en": en, "fr": fr, "code": code})
}

// Each distinct value must map to the same partner in both directions.
// The allowance is a fraction of the rows outside the most common value.
fn check_pair(a: &Column<'_>, b: &Column<'_>, allowed: usize) -> Option<bool> {
    let x = a.raw_keys();
    let y = b.raw_keys();
    let mut forward = vec![usize::MAX; x.slots];
    let mut backward = vec![usize::MAX; y.slots];
    let (mut violations, mut same, mut compared, mut distinct) = (0, 0, 0, 0);
    for (r, (&left, &right)) in x.ids.iter().zip(&y.ids).enumerate() {
        if left == 0 && right == 0 {
            continue;
        }
        compared += 1;
        if a.values[r] == b.values[r] {
            same += 1;
        }
        if forward[left] == usize::MAX {
            forward[left] = right;
            distinct += 1;
        } else if forward[left] != right {
            violations += 1;
        }
        if backward[right] == usize::MAX {
            backward[right] = left;
        } else if backward[right] != left {
            violations += 1;
        }
        if violations > allowed {
            return None;
        }
    }
    if compared < 3 || distinct < 2 {
        return None;
    }
    let duplicate = same as f64 >= compared as f64 * 0.995;
    (duplicate || !a.numeric || !b.numeric).then_some(duplicate)
}

fn pairs(cols: &[Column<'_>], rows: f64) -> Vec<Value> {
    let slack = (rows * 0.01).floor().max(1.0);
    let candidates: Vec<_> = cols
        .iter()
        .filter(|c| {
            c.distinct >= 2.0
                && yes(&c.stat["exact_distinct"])
                && c.filled >= rows * 0.5
                && c.distinct <= c.filled * 0.5
        })
        .map(|c| {
            let top: Vec<f64> = c.stat["top"]
                .as_array()
                .into_iter()
                .flatten()
                .take(8)
                .map(|entry| num(&entry["n"]))
                .collect();
            (c, top)
        })
        .collect();
    let mut output = vec![];
    let mut known = FxHashSet::default();
    for (i, (left, sizes)) in candidates.iter().enumerate() {
        let Some(&largest) = sizes.first() else {
            continue;
        };
        let telling = left.filled - largest;
        if telling < (left.filled * 0.05).max(3.0) {
            continue;
        }
        let allowed = (telling * 0.02).floor() as usize;
        for (right, other) in &candidates[i + 1..] {
            let gap = (left.distinct.max(right.distinct) * 0.02).round().max(1.0);
            if (left.distinct - right.distinct).abs() > gap
                || sizes.len() != other.len()
                || sizes.iter().zip(other).any(|(x, y)| (x - y).abs() > slack)
            {
                continue;
            }
            if let Some(duplicate) = check_pair(left, right, allowed) {
                known.insert((left.index, right.index));
                output.push(describe_pair(left, right, duplicate));
            }
        }
    }

    // A language marker in the heading can also pair two unique columns.
    let mut slots = Ordered::<String, [Option<usize>; 2]>::default();
    for c in cols {
        let Some(english) = c.language() else {
            continue;
        };
        let key = text(&c.name["normal"])
            .split(' ')
            .filter(|w| {
                !matches!(
                    *w,
                    "en" | "eng"
                        | "english"
                        | "anglais"
                        | "ang"
                        | "e"
                        | "fr"
                        | "fra"
                        | "fre"
                        | "french"
                        | "francais"
                        | "f"
                )
            })
            .collect::<Vec<_>>()
            .join(" ");
        if !key.is_empty() {
            slots.entry(key).or_default()[if english { 0 } else { 1 }].get_or_insert(c.index);
        }
    }
    for [en, fr] in slots.into_values() {
        if let (Some(a), Some(b)) = (en, fr) {
            if known.contains(&(a.min(b), a.max(b))) {
                continue;
            }
            let (e, f) = (cols[a].id, cols[b].id);
            output
                .push(json!({"a": e, "b": f, "kind": "language", "en": e, "fr": f, "code": null}));
        }
    }
    output
}

#[derive(Copy, Clone)]
struct PeriodColumn {
    index: usize,
    ord: i64,
}

// Accept only rows with a complete set of parts. Suppressed values give no evidence.
fn verified_total(cols: &[Column<'_>], total: usize, parts: &[usize]) -> bool {
    let mut complete = 0;
    let mut agree = 0;
    'rows: for (r, &whole) in cols[total].numbers.iter().enumerate() {
        if whole.is_nan() {
            continue;
        }
        let mut sum = 0.0;
        for &c in parts {
            let part = cols[c].numbers[r];
            if part.is_nan() {
                continue 'rows;
            }
            sum += part;
        }
        complete += 1;
        if (whole - sum).abs() <= (whole.abs() * 0.005).max(0.5) {
            agree += 1;
        }
    }
    complete >= 5 && agree as f64 >= complete as f64 * 0.95
}

// A total can cover the full series or just the months or quarters of one year.
fn wide_totals(
    cols: &[Column<'_>],
    members: &[PeriodColumn],
    grain: &str,
    stem: &str,
) -> (Value, Vec<Value>) {
    let mut total = Value::Null;
    let mut by_period = Vec::new();
    for c in cols {
        if c.number().is_null()
            || !yes(&c.name["total"])
            || members.iter().any(|m| m.index == c.index)
        {
            continue;
        }
        let p = &c.period_name;
        let hint = if p.is_null() {
            text(&c.name["normal"])
        } else {
            text(&p["stem"])
        };
        let rest = hint
            .split(' ')
            .filter(|w| {
                !matches!(
                    *w,
                    "total"
                        | "totals"
                        | "totaux"
                        | "tot"
                        | "somme"
                        | "sum"
                        | "ytd"
                        | "cumul"
                        | "cumulatif"
                        | "ensemble"
                        | "all"
                )
            })
            .collect::<Vec<_>>()
            .join(" ");
        if rest != stem {
            continue;
        }
        let year = p["grain"] == "year";
        let per = match grain {
            "month" => 12,
            "quarter" => 4,
            _ => 0,
        };
        let parts: Vec<_> = members
            .iter()
            .filter(|m| !year || per == 0 || m.ord.div_euclid(per) == num(&p["ord"]) as i64)
            .map(|m| m.index)
            .collect();
        if parts.len() < 2 {
            continue;
        }
        let verified = verified_total(cols, c.index, &parts);
        let covers: Vec<_> = parts.iter().map(|&i| cols[i].id).collect();
        let period = if p.is_null() {
            Value::Null
        } else {
            json!({"grain":p["grain"], "ord":p["ord"]})
        };
        let entry = json!({"id": c.id, "verified": verified, "covers": covers, "period": period});
        if year && parts.len() < members.len() {
            by_period.push(entry);
        } else if total.is_null() || (verified && !yes(&total["verified"])) {
            total = entry;
        }
    }
    (total, by_period)
}

fn as_months(members: &[PeriodColumn]) -> Option<Vec<i64>> {
    let epoch = NaiveDate::from_ymd_opt(1970, 1, 1)?;
    let mut day = 0;
    let mut months = Vec::with_capacity(members.len());
    for m in members {
        let date = epoch.checked_add_signed(Duration::try_days(m.ord)?)?;
        if day != 0 && date.day() != day {
            return None;
        }
        day = date.day();
        let month = i64::from(date.year()) * 12 + i64::from(date.month0());
        if months.last() == Some(&month) {
            return None;
        }
        months.push(month);
    }
    Some(months)
}

fn wide_groups(cols: &[Column<'_>]) -> (Vec<Value>, Vec<bool>) {
    let mut groups = Ordered::<(String, String), Vec<PeriodColumn>>::default();
    for c in cols.iter().filter(|c| c.numeric) {
        let fallback;
        let p = if c.period_name.is_null() {
            fallback = parse_period_name(c.id);
            if fallback.is_null() {
                continue;
            }
            &fallback
        } else {
            &c.period_name
        };
        let key = (text(&p["grain"]).to_owned(), text(&p["stem"]).to_owned());
        let member = PeriodColumn {
            index: c.index,
            ord: num(&p["ord"]) as i64,
        };
        groups.entry(key).or_default().push(member);
    }
    // Merge flags such as "2018p" into a plain year series only if no year conflicts.
    let neutral: Vec<_> = groups
        .keys()
        .filter(|(_, stem)| {
            matches!(
                stem.as_str(),
                "p" | "r" | "e" | "f" | "*" | "n" | "nb" | "nbr" | "nombre" | "count"
            )
        })
        .cloned()
        .collect();
    for key in neutral {
        let plain = (key.0.clone(), String::new());
        if let Some(existing) = groups.get(&plain) {
            if groups[&key]
                .iter()
                .any(|v| existing.iter().any(|u| u.ord == v.ord))
            {
                continue;
            }
            if let Some(extra) = groups.shift_remove(&key) {
                groups.entry(plain).or_default().extend(extra);
            }
        }
    }
    let mut output = Vec::new();
    let mut taken = vec![false; cols.len()];
    for ((mut grain, stem), mut members) in groups {
        if members.len() < 3 {
            continue;
        }
        members.sort_unstable_by_key(|m| m.ord);
        if members.windows(2).any(|chunk| chunk[0].ord == chunk[1].ord) {
            continue;
        }
        if grain == "day" {
            if let Some(months) = as_months(&members) {
                grain = "month".into();
                for (m, ord) in members.iter_mut().zip(months) {
                    m.ord = ord;
                }
            }
        }
        let (total, period_totals) = wide_totals(cols, &members, &grain, &stem);
        let columns: Vec<_> = members
            .iter()
            .map(|m| {
                taken[m.index] = true;
                json!({"id":cols[m.index].id, "ord":m.ord})
            })
            .collect();
        output.push(json!({"grain":grain, "stem":stem, "columns":columns, "total":total, "period_totals":period_totals}));
    }
    (output, taken)
}

fn derived_totals(cols: &[Column<'_>], taken: &[bool]) -> Vec<Value> {
    let measures: Vec<_> = cols
        .iter()
        .filter(|c| c.numeric && !taken[c.index])
        .collect();
    if !(3..=30).contains(&measures.len()) {
        return vec![];
    }
    let parts: Vec<_> = measures
        .iter()
        .filter(|c| !yes(&c.name["total"]))
        .map(|c| c.index)
        .collect();
    if parts.len() < 2 {
        return vec![];
    }
    let covers: Vec<_> = parts.iter().map(|&i| cols[i].id).collect();
    measures
        .iter()
        .filter(|c| yes(&c.name["total"]) && verified_total(cols, c.index, &parts))
        .map(|c| json!({"id":c.id, "covers":covers, "verified":true}))
        .collect()
}

fn fiscal_year(c: &Column<'_>) -> bool {
    let p = &c.stat["period"];
    p["grain"] == "fiscal_year" && num(&p["parsed"]) >= c.real * 0.9
}

fn year_like(c: &Column<'_>) -> bool {
    let n = c.number();
    !n.is_null()
        && num(&n["integer_share"]) >= 0.99
        && num(&n["min"]) >= 1800.0
        && num(&n["max"]) <= 2100.0
}

fn year_part<'a>(c: &'a Column<'_>) -> Option<&'a str> {
    let p = &c.stat["period"];
    let part = text(&p["part"]);
    if !part.is_empty() && num(&p["parsed"]) >= c.real * 0.9 {
        return Some(part);
    }
    let n = c.number();
    if n.is_null()
        || num(&n["integer_share"]) < 0.99
        || !yes(&c.name["yearPart"])
        || num(&n["min"]) < 1.0
    {
        return None;
    }
    let label = text(&c.name["normal"]);
    let max = num(&n["max"]);
    if max <= 4.0
        && ["quarter", "trimestre", "qtr"]
            .iter()
            .any(|s| label.contains(*s))
    {
        Some("quarter")
    } else if max <= 12.0 {
        Some("month")
    } else {
        None
    }
}

fn composite_times(cols: &[Column<'_>], complete: bool) -> Vec<Value> {
    let years: Vec<_> = cols
        .iter()
        .filter(|c| c.distinct >= 1.0 && (year_like(c) || fiscal_year(c)))
        .take(4)
        .collect();
    if years.is_empty() {
        return vec![];
    }
    let mut output = Vec::new();
    for (c, part) in cols
        .iter()
        .filter_map(|c| year_part(c).map(|p| (c, p)))
        .take(6)
    {
        // A bit per month or quarter. Entries sharing a spelling parse only once.
        let mut cache = FxHashMap::<&str, u16>::default();
        let bits: Vec<u16> = c
            .values
            .iter()
            .map(|s| {
                if s.is_empty() {
                    return 0;
                }
                *cache.entry(s.as_str()).or_insert_with(|| {
                    parse_part(s, part)
                        .filter(|v| (1..=12).contains(v))
                        .map_or(0, |v| 1_u16 << (v - 1))
                })
            })
            .collect();
        for year in &years {
            if year.index == c.index {
                continue;
            }
            let mut by_year = Ordered::<&str, u16>::default();
            for (s, &part_mask) in year.values.iter().zip(&bits) {
                if !s.is_empty() && part_mask != 0 {
                    *by_year.entry(s.as_str()).or_default() |= part_mask;
                }
            }
            let periods: usize = by_year.values().map(|m| m.count_ones() as usize).sum();
            if periods <= by_year.len() {
                continue;
            }
            let mut entry = json!({"year":year.id, "part":c.id, "grain":part, "periods":periods, "years":by_year.len()});
            if fiscal_year(year) {
                entry["fiscal"] = json!(true);
            }
            if complete {
                let most = by_year.values().map(|m| m.count_ones()).max().unwrap_or(0);
                let incomplete: Vec<_> = by_year
                    .iter()
                    .filter(|(_, found)| found.count_ones() < most)
                    .map(|(&s, _)| s)
                    .take(60)
                    .collect();
                if !incomplete.is_empty() {
                    entry["incomplete"] = json!(incomplete);
                }
            }
            output.push(entry);
        }
    }
    output
}

fn median(sorted: &[f64]) -> f64 {
    let middle = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[middle]
    } else {
        (sorted[middle - 1] + sorted[middle]) / 2.0
    }
}

// Detect categories whose typical measurements differ by orders of magnitude.
fn scale_mixes(cols: &[Column<'_>]) -> Vec<Value> {
    let measures = cols
        .iter()
        .filter(|c| c.numeric && num(&c.number()["distinct"]) > 2.0)
        .take(6);
    let mut categories: Vec<_> = cols
        .iter()
        .filter(|c| {
            let repeats = c.distinct >= 2.0 && c.distinct <= c.filled * 0.5;
            let flag = !c.number().is_null()
                && num(&c.number()["integer_share"]) >= 0.99
                && c.distinct <= 12.0;
            c.category || (repeats && (flag || (c.naming() && !c.numeric)))
        })
        .collect();
    categories.sort_by_key(|c| !c.naming());
    categories.truncate(10);
    let mut output = Vec::new();
    for m in measures {
        for c in &categories {
            let keys = c.keys();
            let mut groups = vec![Vec::new(); keys.slots];
            let mut order = Vec::new();
            for (&key, &value) in keys.ids.iter().zip(m.numbers) {
                if key == 0 || value.is_nan() {
                    continue;
                }
                let list = &mut groups[key];
                if list.is_empty() {
                    order.push(key);
                }
                list.push(value.abs());
            }
            let mut spreads = Vec::new();
            let (mut whole, mut fractional) = (false, false);
            for key in order {
                let list = &mut groups[key];
                if list.len() < 5 {
                    continue;
                }
                list.sort_unstable_by(f64::total_cmp);
                let mid = median(list);
                if mid > 0.0 {
                    spreads.push((mid, list[list.len() / 4], list[list.len() * 3 / 4]));
                }
                if list.iter().all(|v| v.fract() == 0.0) {
                    whole = true;
                } else {
                    fractional = true;
                }
            }
            if spreads.len() < 2 {
                continue;
            }
            // JS sorts by median only, preserving the original order for ties.
            spreads.sort_by(|a, b| a.0.total_cmp(&b.0));
            let ratio = spreads[spreads.len() - 1].0 / spreads[0].0;
            let separate = spreads
                .windows(2)
                .any(|s| s[0].2 > 0.0 && s[0].2 * 10.0 <= s[1].1);
            if ratio >= 1000.0 && (spreads.len() >= 3 || separate) {
                output.push(
                    json!({"measure":m.id, "by":c.id, "ratio":ratio.round(), "groups":spreads.len(),
                    "mixed_kinds":whole && fractional, "separate":separate}),
                );
            }
        }
    }
    output
}

// One number can be repeated across many rows of the same contract or project.
// Use direct indexes for the keys and match +0 and -0 as one Map key.
fn repeated_figures(cols: &[Column<'_>], rows: f64) -> Vec<Value> {
    let measures = cols
        .iter()
        .filter(|c| {
            c.numeric && num(&c.number()["distinct"]) >= 5.0 && c.distinct <= c.filled * 0.8
        })
        .take(8);
    let mut keys: Vec<_> = cols
        .iter()
        .filter(|c| {
            !c.numeric
                && !c.date
                && c.distinct >= 5.0
                && c.distinct <= c.filled * 0.95
                && c.filled >= rows * 0.8
        })
        .collect();
    keys.sort_by(|x, y| y.distinct.total_cmp(&x.distinct));
    keys.truncate(8);
    let mut output = Vec::new();
    for m in measures {
        for c in &keys {
            let codes = c.raw_keys();
            let mut totals = vec![(0.0, 0_usize); codes.slots];
            let mut breaks = 0;
            for (&k, &v) in codes.ids.iter().zip(m.numbers) {
                if k == 0 || v.is_nan() {
                    continue;
                }
                let (first, size) = &mut totals[k];
                if *size == 0 {
                    *first = v;
                } else if *first != v {
                    breaks += 1;
                }
                *size += 1;
            }
            let (mut repeated, mut groups, mut commonest) = (0, 0, 0);
            let mut values = FxHashMap::<u64, usize>::default();
            for (first, size) in totals {
                if size < 2 {
                    continue;
                }
                repeated += size;
                groups += 1;
                let code = if first == 0.0 { 0 } else { first.to_bits() };
                let count = values.entry(code).or_default();
                *count += 1;
                commonest = commonest.max(*count);
            }
            if groups >= 5
                && repeated as f64 >= (rows * 0.2).max(20.0)
                && breaks as f64 <= repeated as f64 * 0.02
                && values.len() >= 5
                && commonest as f64 <= groups as f64 * 0.6
            {
                output.push(json!({"measure":m.id, "by":c.id, "groups":groups}));
                break;
            }
        }
    }
    output
}

// Several breakdowns of the same population can add to the same total.
// Equal-size groups are not sufficient evidence of repeated partitions.
fn repeated_partitions(cols: &[Column<'_>], complete: bool) -> Vec<Value> {
    if !complete {
        return vec![];
    }
    let measures: Vec<_> = cols
        .iter()
        .filter(|c| c.numeric && num(&c.number()["distinct"]) > 2.0 && !yes(&c.number()["percent"]))
        .take(8)
        .collect();
    let mut output = Vec::new();
    for c in cols
        .iter()
        .filter(|c| c.category && (3.0..=30.0).contains(&c.distinct))
    {
        for m in &measures {
            let codes = c.keys();
            let mut sums = vec![(0.0, 0_usize); codes.slots];
            for (&k, &v) in codes.ids.iter().zip(m.numbers) {
                if k == 0 || v.is_nan() {
                    continue;
                }
                let (sum, size) = &mut sums[k];
                *sum += v;
                *size += 1;
            }
            let mut values: Vec<_> = sums
                .iter()
                .map(|&(sum, _)| sum)
                .filter(|v| *v > 0.0)
                .collect();
            if values.len() < 3 {
                continue;
            }
            values.sort_unstable_by(f64::total_cmp);
            let mid = median(&values);
            let (mut close, mut smallest, mut largest) = (0, usize::MAX, 0);
            for (sum, size) in sums {
                if sum > 0.0 && (sum - mid).abs() <= mid * 0.01 {
                    close += 1;
                    smallest = smallest.min(size);
                    largest = largest.max(size);
                }
            }
            if close >= 3
                && close as f64 >= values.len() as f64 * 0.6
                && largest as f64 >= smallest as f64 * 1.5
            {
                output.push(json!({"by":c.id, "measure":m.id, "groups":values.len()}));
                break;
            }
        }
    }
    output
}

fn key_column(c: &Column<'_>) -> bool {
    if c.filled == 0.0 || !c.period_name.is_null() {
        return false;
    }
    let p = &c.stat["period"];
    if p["format"] == "year"
        && num(&p["parsed"]) >= c.real * 0.9
        && num(&p["min"]) >= 1800.0
        && num(&p["max"]) <= 2100.0
    {
        return true;
    }
    let n = c.number();
    if n.is_null() || num(&n["parsed"]) < (c.real * 0.5).max(1.0) {
        return true;
    }
    if num(&n["integer_share"]) < 0.99
        || c.distinct > 200.0
        || yes(&c.name["additive"])
        || yes(&c.name["nonAdditive"])
        || yes(&c.name["unitInName"])
    {
        return false;
    }
    let dense = num(&n["distinct"]) / (num(&n["max"]) - num(&n["min"]) + 1.0).max(1.0) >= 0.5;
    c.distinct <= c.filled * 0.2 || dense
}

// Match JS keys exactly, including the separator. The gap histogram must
// retain first-seen order when two gaps tie for the highest count.
fn duplicate_keys(cols: &[Column<'_>], complete: bool, skip: &[bool]) -> f64 {
    if !complete || cols.is_empty() {
        return 0.0;
    }
    let keys: Vec<_> = cols.iter().filter(|c| key_column(c)).collect();
    if keys.is_empty() {
        return 0.0;
    }
    let mut seen = FxHashMap::<String, (usize, usize)>::default();
    let mut gaps = Ordered::<usize, usize>::default();
    let (mut counted, mut repeated, mut gap_count) = (0, 0, 0);
    for (r, &ignored) in skip.iter().enumerate() {
        if ignored {
            continue;
        }
        let mut key = String::new();
        for (i, c) in keys.iter().enumerate() {
            if i != 0 {
                key.push('\u{1f}');
            }
            key.push_str(&c.values[r]);
        }
        if key.len() == keys.len() - 1 {
            continue;
        }
        let (last, count) = seen.entry(key).or_default();
        if *count > 0 {
            let gap = counted - *last;
            *gaps.entry(gap).or_default() += 1;
            repeated += if *count == 1 { 2 } else { 1 };
            gap_count += 1;
        }
        *last = counted;
        *count += 1;
        counted += 1;
    }
    if counted == 0 || repeated == 0 {
        return 0.0;
    }
    let (mut common, mut common_gap) = (0, 0);
    for (gap, count) in gaps {
        if count > common {
            common = count;
            common_gap = gap;
        }
    }
    if common_gap >= 2 && common as f64 >= gap_count as f64 * 0.6 {
        repeated as f64 / counted as f64
    } else {
        0.0
    }
}

pub fn analyze(
    stats: &[Value],
    matrix: &[Vec<String>],
    numbers: &[Vec<f64>],
    complete: bool,
    skip: &[bool],
    names: &[Value],
) -> (Value, Value) {
    let cols: Vec<_> = stats
        .iter()
        .enumerate()
        .map(|(i, stat)| Column::new(i, stat, &names[i], &matrix[i], &numbers[i]))
        .collect();
    let rows = matrix.first().map_or(0, Vec::len) as f64;
    let paired = pairs(&cols, rows);
    let (wide, taken) = wide_groups(&cols);
    let totals = derived_totals(&cols, &taken);
    let composite = composite_times(&cols, complete);
    let mixes = scale_mixes(&cols);
    let repeated = repeated_figures(&cols, rows);
    let partitions = repeated_partitions(&cols, complete);
    let stacked = duplicate_keys(&cols, complete, skip);
    let groups = json!({
        "wide": wide,
        "derived_totals": totals,
        "composite_time": composite,
        "scale_mixed": mixes,
        "repeated": repeated,
        "partitions": partitions,
        "duplicate_keys": stacked,
    });
    (Value::Array(paired), groups)
}
