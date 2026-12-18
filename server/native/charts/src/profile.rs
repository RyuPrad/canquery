//! Bounded, column-major equivalent of profileSample. Use the same order as
//! the existing sample query so ties and the first and last rows are stable.
use crate::{columns, groups, numbers, tokens};
use serde_json::{json, Map, Value};

pub struct Sample {
    pub ids: Vec<i64>,
    pub raw: Vec<Vec<String>>,
}

impl Sample {
    pub fn new(width: usize, len: usize) -> Self {
        Sample {
            ids: Vec::with_capacity(len),
            raw: (0..width).map(|_| Vec::with_capacity(len)).collect(),
        }
    }
}

#[derive(Default)]
struct Findings {
    headers: Vec<usize>,
    second: Vec<usize>,
    unit: Vec<usize>,
    tail: Vec<usize>,
    units: Map<String, Value>,
    total_rows: usize,
    totals: Map<String, Value>,
    aggregates: Map<String, Value>,
    sections: Map<String, Value>,
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.)
}
fn lower_eq(value: &str, a: &str, b: &str) -> bool {
    if value.is_ascii() {
        value.eq_ignore_ascii_case(a) || value.eq_ignore_ascii_case(b)
    } else {
        let lower = value.to_lowercase();
        lower == a || lower == b
    }
}
fn remember(map: &mut Map<String, Value>, id: &str, label: &str, limit: usize) {
    let dest = map
        .entry(id)
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .unwrap();
    if dest.len() < limit {
        let key = Value::String(label.to_lowercase());
        if !dest.contains(&key) {
            dest.push(key)
        }
    }
}
fn row_findings(
    stats: &[Value],
    matrix: &[Vec<String>],
    ids: &[i64],
    parsed: &[Vec<f64>],
) -> Findings {
    let numeric: Vec<_> = stats
        .iter()
        .map(|stat| {
            let parsed = num(&stat["number"]["parsed"]);
            let real = num(&stat["real_cells"]);
            parsed >= 3.0 && real > 0.0 && parsed / real >= 0.6
        })
        .collect();
    let count = numeric.iter().filter(|&&n| n).count();
    let names: Vec<_> = stats
        .iter()
        .map(|stat| stat["id"].as_str().unwrap())
        .collect();
    let labels: Vec<_> = stats
        .iter()
        .map(|stat| {
            (
                stat["id"].as_str().unwrap().to_lowercase(),
                stat["label"].as_str().unwrap().to_lowercase(),
            )
        })
        .collect();
    let mut found = Findings::default();
    if count >= 2 {
        for r in (0..ids.len()).rev() {
            if found.tail.len() > 60 {
                break;
            }
            let (mut numbers, mut words, mut filled) = (0, 0, 0);
            for (c, col) in matrix.iter().enumerate() {
                let v = &col[r];
                if v.is_empty() {
                    continue;
                }
                filled += 1;
                if !numeric[c] || tokens::is_missing_token(v) {
                    continue;
                }
                if parsed[c][r].is_nan() {
                    words += 1
                } else {
                    numbers += 1
                }
            }
            if filled == 0 {
                continue;
            }
            if numbers > 0 || words == 0 {
                break;
            }
            found.tail.push(r);
        }
        if found.tail.len() > 60 || ids.len() - found.tail.len() < 5 {
            found.tail.clear()
        }
    }
    for (r, &id) in ids.iter().enumerate() {
        let (mut filled, mut echoes, mut numbers, mut words) = (0usize, 0usize, 0usize, 0usize);
        let mut total = false;
        let mut last = 0;
        let mut units = Map::new();
        for (c, col) in matrix.iter().enumerate() {
            let v = &col[r];
            if v.is_empty() {
                continue;
            }
            filled += 1;
            last = c;
            if lower_eq(v, &labels[c].0, &labels[c].1) {
                echoes += 1;
            }
            if numeric[c] {
                if tokens::is_missing_token(v) {
                    continue;
                }
                if parsed[c][r].is_nan() {
                    words += 1;
                    if id <= 3 && count >= 2 && columns::unit_token(v) {
                        units.insert(names[c].into(), Value::String(v.clone()));
                    }
                } else {
                    numbers += 1
                }
            } else if tokens::is_total_label(v) {
                total = true;
                remember(&mut found.totals, names[c], v, 5);
            } else if tokens::is_aggregate_label(v) {
                remember(&mut found.aggregates, names[c], v, 10);
            }
        }
        if filled == 0 {
            continue;
        }
        if total {
            found.total_rows += 1;
        }
        if filled == 1 && count >= 2 && r > 0 && !numeric[last] {
            let x = found.sections.entry(names[last]).or_insert(json!(0));
            *x = json!(x.as_u64().unwrap() + 1);
        }
        if filled >= 2
            && echoes >= 2
            && (echoes * 10 >= filled * 6
                || (echoes * 10 >= filled * 3 && numbers == 0 && words >= 1))
        {
            found.headers.push(r);
            continue;
        }
        if id > 3 || count < 2 || words < 2 || words * 2 < count {
            continue;
        }
        if units.len() * 10 >= words * 6 {
            found.unit.push(r);
            found.units.extend(units);
        } else {
            found.second.push(r);
        }
    }
    found
}

fn read(
    columns: &[Value],
    matrix: &[Vec<String>],
    changed: &[Vec<bool>],
    skip: &[bool],
    complete: bool,
    scale: f64,
    ids: &[i64],
) -> (Vec<Value>, Vec<Vec<f64>>, Findings) {
    let stats: Vec<_> = columns
        .iter()
        .enumerate()
        .map(|(c, col)| {
            columns::profile_column(col, &matrix[c], &changed[c], complete, skip, scale)
        })
        .collect();
    let parsed: Vec<_> = stats
        .iter()
        .zip(matrix)
        .map(|(s, vs)| {
            if let Some(rule) = numbers::Rule::read(&s["number"]["rule"]) {
                vs.iter()
                    .map(|v| {
                        if v.is_empty() {
                            f64::NAN
                        } else {
                            rule.parse_prepped(v).unwrap_or(f64::NAN)
                        }
                    })
                    .collect()
            } else {
                vec![f64::NAN; ids.len()]
            }
        })
        .collect();
    let found = row_findings(&stats, matrix, ids, &parsed);
    (stats, parsed, found)
}

// The scan is exact only on complete samples. An unnamed grand total may
// sit on the first or last line, and a nested subtotal may face either way.
fn nested_rows(
    stats: &[Value],
    matrix: &[Vec<String>],
    parsed: &[Vec<f64>],
    reasons: &mut [Option<&'static str>],
    skip: &mut [bool],
) -> usize {
    let count = skip.len();
    let numeric: Vec<usize> = (0..stats.len())
        .filter(|&c| {
            groups::numeric_like(&stats[c]) && num(&stats[c]["sequence"]["row_number_share"]) < 0.99
        })
        .collect();
    let textual: Vec<usize> = (0..stats.len())
        .filter(|&c| stats[c]["number"].is_null() && num(&stats[c]["filled"]) >= count as f64 * 0.5)
        .collect();
    let carries = |r: usize| numeric.iter().any(|&c| !parsed[c][r].is_nan());
    let mut figures: Vec<usize> = (0..count).filter(|&r| !skip[r] && carries(r)).collect();
    if figures.len() >= 5 && !numeric.is_empty() {
        let last = *figures.last().unwrap();
        for r in [last, figures[0]] {
            if textual.is_empty() || textual.iter().any(|&c| !matrix[c][r].is_empty()) {
                continue;
            }
            let agrees = numeric.iter().all(|&c| {
                let xs = &parsed[c];
                if xs[r].is_nan() {
                    return true;
                }
                let mut total = 0.;
                let mut n = 0;
                for &i in &figures {
                    if r == i || xs[i].is_nan() {
                        continue;
                    }
                    total += xs[i];
                    n += 1;
                }
                n >= 3 && xs[r] != 0. && (xs[r] - total).abs() <= total.abs() * 0.005
            });
            if agrees {
                reasons[r] = Some("total");
                skip[r] = true;
                if r == last {
                    for i in r + 1..count {
                        if !skip[i] && !carries(i) {
                            reasons[i] = Some("note");
                            skip[i] = true;
                        }
                    }
                }
                break;
            }
        }
    }
    if numeric.len() < 2 || figures.len() > 500 {
        return 0;
    }
    figures.retain(|&r| !skip[r]);
    let sums_to = |i: usize, step: isize| {
        let r = figures[i];
        let mut sums = vec![0.; numeric.len()];
        for k in 1..=40 {
            let Some(&other) = figures.get((i as isize + step * k) as usize) else {
                return false;
            };
            for (j, &c) in numeric.iter().enumerate() {
                if !parsed[c][other].is_nan() {
                    sums[j] += parsed[c][other]
                }
            }
            if k >= 2
                && numeric.iter().enumerate().all(|(j, &c)| {
                    let x = parsed[c][r];
                    x.is_nan() || (x - sums[j]).abs() <= x.abs() * 0.005 + 0.5
                })
            {
                return true;
            }
        }
        false
    };
    let parents = figures
        .iter()
        .enumerate()
        .filter(|&(i, &r)| {
            numeric.iter().filter(|&&c| !parsed[c][r].is_nan()).count() >= 2
                && numeric.iter().any(|&c| parsed[c][r].abs() >= 100.)
                && (sums_to(i, 1) || sums_to(i, -1))
        })
        .count();
    if parents >= 2 && parents * 100 >= figures.len() * 3 {
        parents
    } else {
        0
    }
}

pub fn run(columns: &[Value], names: &[Value], plan: &Value, sample: Sample) -> Value {
    let Sample {
        ids,
        raw: mut matrix,
    } = sample;
    let complete = plan["complete"].as_bool() == Some(true);
    let count = ids.len();
    let width = columns.len();
    let changed: Vec<Vec<bool>> = matrix
        .iter_mut()
        .map(|col| col.iter_mut().map(numbers::prepare_in_place).collect())
        .collect();
    let mut reasons: Vec<Option<&'static str>> = vec![None; count];
    let mut skip = vec![false; count];
    let aside = |r: usize,
                 reason: &'static str,
                 skip: &mut [bool],
                 reasons: &mut [Option<&'static str>],
                 matrix: &mut [Vec<String>]| {
        if skip[r] {
            return;
        }
        reasons[r] = Some(reason);
        skip[r] = true;
        // Cleared cells never count towards the number of padded values.
        for col in matrix.iter_mut() {
            col[r].clear();
        }
    };
    for r in 0..count {
        let filled = matrix.iter().filter(|col| !col[r].is_empty()).count();
        if filled == 0 {
            if complete {
                aside(r, "blank", &mut skip, &mut reasons, &mut matrix);
            }
        } else if filled == 1 || (width >= 5 && filled <= width / 5) {
            let first = &matrix.iter().find(|col| !col[r].is_empty()).unwrap()[r];
            if tokens::is_footnote_label(first)
                || (width >= 3
                    && filled == 1
                    && (first.encode_utf16().count() >= 40 || tokens::is_marked_note(first)))
            {
                aside(r, "note", &mut skip, &mut reasons, &mut matrix);
            }
        }
    }
    let rows = num(&plan["rows"]);
    let scale = if rows > 0. && count > 0 {
        (rows / count as f64).max(1.)
    } else {
        f64::INFINITY
    };
    let (mut stats, mut parsed, mut found) =
        read(columns, &matrix, &changed, &skip, complete, scale, &ids);
    if !found.headers.is_empty()
        || !found.second.is_empty()
        || !found.unit.is_empty()
        || !found.tail.is_empty()
    {
        for (list, kind) in [
            (&found.headers, "header"),
            (&found.second, "second_header"),
            (&found.unit, "unit"),
            (&found.tail, "note"),
        ] {
            for &r in list {
                aside(r, kind, &mut skip, &mut reasons, &mut matrix);
            }
        }
        let units = found.units;
        (stats, parsed, found) = read(columns, &matrix, &changed, &skip, complete, scale, &ids);
        found.units = units;
    }
    if stats.iter().any(|s| {
        s["number"]["rule"]["core"] == "decimal_comma" && s["number"]["ambiguous"] == false
    }) {
        for s in &mut stats {
            if s["number"]["settled"] == "short_integers" {
                s["number"]["ambiguous"] = json!(true);
            }
        }
    }
    for (c, s) in stats.iter_mut().enumerate() {
        if num(&s["number"]["integer_share"]) >= 0.99 {
            s["sequence"] = columns::sequence_of(&ids, &parsed[c], s);
        }
    }
    let nested = if complete && count >= 5 {
        nested_rows(&stats, &matrix, &parsed, &mut reasons, &mut skip)
    } else {
        0
    };
    let (pairs, group_data) = groups::analyze(&stats, &matrix, &parsed, complete, &skip, names);
    let mut excluded: Vec<_> = ids
        .iter()
        .zip(reasons.iter())
        .filter_map(|(id, r)| r.map(|label| json!({"id":id,"reason":label})))
        .collect();
    excluded.sort_by_key(|x| x["id"].as_i64().unwrap());
    let counts = |label: &str| reasons.iter().filter(|v| **v == Some(label)).count();
    let mut result = json!({
        "v":1, "sample":{"rows":count,"table_rows":plan["rows"],"complete":complete,"text_cut":120},
        "rows":{"excluded":excluded,"notes":counts("note"),"headers":counts("header")+counts("second_header"),
        "unit_rows":counts("unit"),"blank_rows":counts("blank"),"units":found.units,"total_rows":found.total_rows,
        "total_labels":found.totals,"aggregate_labels":found.aggregates,"sections":found.sections,"nested":nested}
    });
    result["columns"] = Value::Array(stats);
    result["pairs"] = pairs;
    result["groups"] = group_data;
    result
}
