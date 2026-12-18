//! Unfiltered automatic counts. Keep the SQL contract of db/chartQueries.js:
//! count each raw spelling first, then merge normalized groups before ranking.
use crate::{
    database::Database,
    numbers,
    scan::{self, Frame, Wire},
    Error, Result,
};
use chrono::{Datelike, NaiveDate};
use indexmap::IndexSet;
use polars_core::prelude::{DataFrame, GroupsIndicator, IntoColumn, UInt32Chunked};
use regex::Regex;
use serde::{de::IgnoredAny, Deserialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

#[derive(Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum Type {
    Text,
    Integer,
    Numeric,
    Date,
    Timestamptz,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub id: String,
    #[serde(rename = "type")]
    ty: Type,
}

impl Source {
    pub fn category(&self) -> Wire {
        match self.ty {
            Type::Text => Wire::Category,
            _ => Wire::Scalar,
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Grain {
    Day,
    Month,
    Quarter,
    Year,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DateOrder {
    Mdy,
    Dmy,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Key {
    Category {
        column: Source,
    },
    Date {
        column: Source,
        grain: Grain,
        #[serde(default)]
        skip: Vec<String>,
    },
    DayFirst {
        column: Source,
        grain: Grain,
        order: DateOrder,
    },
}

impl Key {
    pub fn column(&self) -> &Source {
        match self {
            Self::Category { column }
            | Self::Date { column, .. }
            | Self::DayFirst { column, .. } => column,
        }
    }

    pub fn wire(&self) -> Result<Wire> {
        match self {
            Self::Category { column } => Ok(column.category()),
            Self::Date { column, skip, .. } => {
                if skip.len() > 64 {
                    return Err(Error::Limit);
                }
                match column.ty {
                    Type::Text => Ok(Wire::IsoDay),
                    Type::Date => Ok(Wire::Date),
                    Type::Timestamptz => Ok(Wire::Timestamp),
                    _ => Err(Error::Unsupported),
                }
            }
            Self::DayFirst { column, .. } if matches!(column.ty, Type::Text) => Ok(Wire::DayFirst),
            _ => Err(Error::Unsupported),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum By {
    N,
    Key,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Rank {
    by: By,
    limit: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Set {
    pub key: Key,
    rank: Vec<Rank>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Total {
    pub column: Source,
    labels: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Batch {
    pub table_name: String,
    pub sets: Vec<Set>,
    pub totals: Vec<Total>,
    pub excluded: Vec<i64>,
    measures: Vec<IgnoredAny>,
    scope: Option<IgnoredAny>,
    #[serde(rename = "where")]
    filter: Option<IgnoredAny>,
}

impl Batch {
    fn parse(spec: Value) -> Result<Self> {
        let plan: Self = serde_json::from_value(spec).map_err(|_| Error::Unsupported)?;
        if plan.scope.is_some() || plan.filter.is_some() || !plan.measures.is_empty() {
            return Err(Error::Unsupported);
        }
        if !(1..=8).contains(&plan.sets.len())
            || plan.totals.len() > 120
            || plan.excluded.len() > 25_000
            || plan.excluded.iter().any(|&id| id < 1)
            || plan.totals.iter().any(|t| {
                !(1..=1000).contains(&t.labels.len()) || t.labels.iter().any(|s| s.contains('\0'))
            })
        {
            return Err(Error::Invalid);
        }
        for set in &plan.sets {
            if !(1..=2).contains(&set.rank.len())
                || set.rank.iter().any(|r| !(1..=1000).contains(&r.limit))
            {
                return Err(Error::Invalid);
            }
        }
        Ok(plan)
    }
}

// Match the UTC date range of sqlDateKey. A timestamp uses microseconds
// since PostgreSQL's epoch, including negatives for days before 2000.
const DAY_MICROS: i64 = 86_400_000_000;
fn typed_date(raw: &[u8], wire: Wire) -> Result<Option<NaiveDate>> {
    let epoch = NaiveDate::from_ymd_opt(2000, 1, 1).unwrap();
    let days = if wire == Wire::Date {
        i64::from(i32::from_be_bytes(
            raw.try_into().map_err(|_| Error::Invalid)?,
        ))
    } else {
        let micros = i64::from_be_bytes(raw.try_into().map_err(|_| Error::Invalid)?);
        let d = micros.div_euclid(DAY_MICROS);
        if d == (NaiveDate::from_ymd_opt(9999, 12, 31).unwrap() - epoch).num_days()
            && micros.rem_euclid(DAY_MICROS) != 0
        {
            return Ok(None);
        }
        d
    };
    if !(-150_000..=3_000_000).contains(&days) {
        return Ok(None);
    }
    Ok(epoch
        .checked_add_signed(chrono::Duration::days(days))
        .filter(|date| (1600..=9999).contains(&date.year())))
}

// sqlDayFirstKey accepts an optional time, in either 12 or 24 hour notation.
static DAY_FIRST: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([0-9]{1,2})[/.-]([0-9]{1,2})[/.-]((19|20)[0-9]{2})([ t][0-9:.apm ]{0,14})?$")
        .expect("constant date expression")
});

fn day_first(value: &str, order: DateOrder) -> Option<NaiveDate> {
    let text = value.to_ascii_lowercase();
    let caps = DAY_FIRST.captures(&text)?;
    let (m, d) = match order {
        DateOrder::Mdy => (1, 2),
        DateOrder::Dmy => (2, 1),
    };
    NaiveDate::from_ymd_opt(
        caps[3].parse().ok()?,
        caps[m].parse().ok()?,
        caps[d].parse().ok()?,
    )
}

fn iso_day(value: &str) -> Option<NaiveDate> {
    // COPY selects only the first ten characters of the trimmed text.
    let norm = value.replace('/', "-");
    let d = NaiveDate::parse_from_str(&norm, "%Y-%m-%d").ok()?;
    (d.year() > 0 && d.to_string() == norm).then_some(d)
}

fn spelling(raw: &[u8], key: &Key, wire: Wire) -> Result<String> {
    let text = || std::str::from_utf8(raw).map_err(|_| Error::Invalid);
    let (day, grain) = match key {
        Key::Category { .. } => return Ok(text()?.to_owned()),
        Key::Date { grain, skip, .. } => {
            let day = if wire == Wire::IsoDay {
                iso_day(text()?)
            } else {
                typed_date(raw, wire)?
            };
            if !skip.is_empty() && day.is_some_and(|d| skip.contains(&d.to_string())) {
                return Ok(String::new());
            }
            (day, grain)
        }
        Key::DayFirst { grain, order, .. } => (day_first(text()?, *order), grain),
    };
    let Some(day) = day else {
        return Ok(String::new());
    };
    let year = day.year();
    Ok(match grain {
        Grain::Year => format!("{year:04}-01-01"),
        Grain::Quarter => format!("{year:04}-{:02}-01", day.month0() / 3 * 3 + 1),
        Grain::Month => format!("{year:04}-{:02}-01", day.month()),
        Grain::Day => day.to_string(),
    })
}

// A raw group key has a single spelling. Empty text and null, or dates
// falling in the same period, coincide before spelling counts are taken.
fn keys(frame: &Frame, key: &Key) -> Result<(Vec<String>, Vec<u32>)> {
    let wire = key.wire()?;
    let raw = frame.get(key.column(), wire)?;
    let mut names = IndexSet::new();
    names.insert(String::new());
    let mut remap = Vec::with_capacity(raw.dictionary.len() + 1);
    remap.push(0);
    for bytes in &raw.dictionary {
        let (code, _) = names.insert_full(spelling(bytes, key, wire)?);
        if names.len() > 65_536 {
            return Err(Error::Limit);
        }
        remap.push(code as u32);
    }
    let codes = raw.codes.iter().map(|&id| remap[id as usize]).collect();
    Ok((names.into_iter().collect(), codes))
}

fn ascii_fold(value: &str) -> String {
    let mut label = numbers::prep(value);
    label.make_ascii_lowercase();
    if label.contains("  ") {
        label = label
            .split(' ')
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
    }
    label
}

// PostgreSQL's lower() is locale-specific. Ask that same database for the
// normalized keys of non-ASCII spellings, in bounded batches of distinct text.
fn fold(db: &mut Database, raw: &[&str]) -> Result<Vec<String>> {
    let mut folded = Vec::with_capacity(raw.len());
    for chunk in raw.chunks(2048) {
        let unicode: Vec<_> = chunk.iter().copied().filter(|s| !s.is_ascii()).collect();
        let mut keys = if unicode.is_empty() {
            vec![]
        } else {
            db.fold(&unicode)?
        }
        .into_iter();
        if keys.len() != unicode.len() {
            return Err(Error::Invalid);
        }
        for s in chunk {
            folded.push(if s.is_ascii() {
                ascii_fold(s)
            } else {
                keys.next().ok_or(Error::Invalid)?
            });
        }
    }
    Ok(folded)
}

fn totals(db: &mut Database, frame: &Frame, plan: &Batch) -> Result<Vec<bool>> {
    if plan.totals.is_empty() {
        return Ok(Vec::new());
    }
    let mut mask = vec![false; frame.rows];
    for item in &plan.totals {
        let labels: Vec<_> = item.labels.iter().map(String::as_str).collect();
        let matches: HashSet<_> = fold(db, &labels)?.into_iter().collect();
        let raw = frame.get(&item.column, item.column.category())?;
        let text = raw
            .dictionary
            .iter()
            .map(|v| std::str::from_utf8(v).map_err(|_| Error::Invalid))
            .collect::<Result<Vec<_>>>()?;
        let mut hit = vec![false]; // Null never matches a total label.
        hit.extend(fold(db, &text)?.iter().map(|v| matches.contains(v)));
        for (x, &code) in mask.iter_mut().zip(&raw.codes) {
            *x |= hit[code as usize];
        }
    }
    Ok(mask)
}

#[derive(Default)]
struct Group<'a> {
    key: &'a str,
    raw: &'a str,
    best: u32,
    spellings: usize,
    n: u32,
    nx: u32,
}

impl<'a> Group<'a> {
    fn merge(&mut self, raw: &'a str, live: u32, excluded: u32) {
        // The most frequent live spelling wins. Ties use UTF-8 byte order,
        // as in ORDER BY n DESC, k COLLATE "C".
        if self.spellings == 0 || live > self.best || (live == self.best && raw < self.raw) {
            self.raw = raw;
            self.best = live;
        }
        self.spellings += 1;
        self.n += live;
        self.nx += excluded;
    }
}

fn rank(rows: Vec<Group<'_>>, ranks: &[Rank]) -> Value {
    let count = rows.len();
    let mut indexes: Vec<usize> = (0..count).collect();
    let mut keep = vec![false; count];
    for rank in ranks {
        if rank.limit >= count {
            keep.fill(true);
            break;
        }
        indexes.select_nth_unstable_by(rank.limit, |&i, &j| {
            let (a, b) = (&rows[i], &rows[j]);
            match rank.by {
                By::N => b.n.cmp(&a.n).then_with(|| a.key.cmp(b.key)),
                By::Key => b.key.cmp(a.key),
            }
        });
        for &i in &indexes[..rank.limit] {
            keep[i] = true;
        }
    }
    let mut winners: Vec<_> = rows
        .into_iter()
        .zip(keep)
        .filter_map(|(row, keep)| keep.then_some(row))
        .collect();
    winners.sort_unstable_by(|a, b| a.key.cmp(b.key));
    Value::Array(winners.into_iter().map(|g| json!({
        "key": g.key, "label": numbers::prep(g.raw), "raw": g.raw, "spellings":g.spellings,
        "n": g.n, "nx": g.nx, "groups":count, "measures":[]
    })).collect())
}

fn aggregate_set(db: &mut Database, frame: &Frame, totals: &[bool], set: &Set) -> Result<Value> {
    let (names, codes) = keys(frame, &set.key)?;
    let raw: Vec<_> = names.iter().map(String::as_str).collect();
    let normalized = fold(db, &raw)?;
    group_codes(codes, &names, &normalized, totals, &set.rank)
}

fn group_codes(
    codes: Vec<u32>,
    names: &[String],
    normalized: &[String],
    totals: &[bool],
    ranks: &[Rank],
) -> Result<Value> {
    let rows = codes.len();
    if rows == 0 {
        return Ok(Value::Array(Vec::new()));
    }
    let series = UInt32Chunked::from_vec("key".into(), codes).into_column();
    let df = DataFrame::new(rows, vec![series]).map_err(|_| Error::Invalid)?;
    let ids = df
        .column("key")
        .and_then(|c| c.u32())
        .map_err(|_| Error::Invalid)?;
    let grouped = df.group_by(["key"]).map_err(|_| Error::Invalid)?;
    let positions = grouped.get_groups();
    let counts = positions.group_count();
    let mut groups = HashMap::new();
    for (position, count) in positions.iter().zip(counts.into_no_null_iter()) {
        let id = ids.get(position.first() as usize).ok_or(Error::Invalid)? as usize;
        let excluded = if totals.is_empty() {
            0
        } else {
            (match position {
                GroupsIndicator::Idx((_, indices)) => {
                    indices.iter().filter(|&&i| totals[i as usize]).count()
                }
                GroupsIndicator::Slice([first, n]) => {
                    (first..first + n).filter(|&i| totals[i as usize]).count()
                }
            }) as u32
        };
        let key = normalized[id].as_str();
        let group = groups.entry(key).or_insert_with(|| Group {
            key,
            ..Group::default()
        });
        group.merge(&names[id], count - excluded, excluded);
    }
    Ok(rank(groups.into_values().collect(), ranks))
}

pub fn run(db: &mut Database, spec: Value) -> Result<Value> {
    let plan = Batch::parse(spec)?;
    let frame = scan::read(db, &plan)?;
    let mask = totals(db, &frame, &plan)?;
    let nx = mask.iter().filter(|&&v| v).count();
    let grand = json!({
        "key":null, "label":null, "raw":null, "spellings":1, "n":frame.rows - nx,
        "nx":nx, "groups":1, "measures":[]
    });
    let sets = plan
        .sets
        .iter()
        .map(|set| aggregate_set(db, &frame, &mask, set))
        .collect::<Result<Vec<_>>>()?;
    Ok(json!({ "grand":grand, "sets":sets }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn category_plan() -> Value {
        json!({
            "tableName":"r_012a", "totals":[], "excluded":[], "measures":[],
            "scope":null, "where":null,
            "sets":[{"key":{"kind":"category","column":{"id":"city","type":"TEXT"}},
                "rank":[{"by":"n","limit":20}]}]
        })
    }

    #[test]
    fn only_unfiltered_counts_are_supported() {
        assert!(Batch::parse(category_plan()).is_ok());
        for (field, unsupported) in [
            ("where", json!({"whereSql":"WHERE false"})),
            ("scope", json!({"keys":["2020"]})),
            ("measures", json!([{"column":{"id":"x","type":"INTEGER"}}])),
            ("excluded", json!([-1])),
            ("extra", json!(0)),
            ("sets", json!([])),
        ] {
            let mut plan = category_plan();
            plan[field] = unsupported;
            assert!(Batch::parse(plan).is_err());
        }
        for bad in [
            json!([]),
            json!([{"by":"sum", "measure":0,"limit":10}]),
            json!([{"by":"n","limit":0}]),
            json!([{"by":"key","limit":1001}]),
        ] {
            let mut plan = category_plan();
            plan["sets"][0]["rank"] = bad;
            assert!(Batch::parse(plan).is_err());
        }
    }

    #[test]
    fn typed_dates_follow_utc_limits_and_placeholder_days() {
        let key: Key = serde_json::from_value(json!({
            "kind":"date","column":{"id":"d","type":"TIMESTAMPTZ"},"grain":"quarter","skip":["2000-01-01"]
        })).unwrap();
        let bucket = |t: i64| spelling(&t.to_be_bytes(), &key, Wire::Timestamp).unwrap();
        assert_eq!(bucket(-1), "1999-10-01");
        assert_eq!(bucket(0), "");
        assert_eq!(bucket(DAY_MICROS), "2000-01-01");
        assert_eq!(bucket(i64::MAX), "");
        let last = (NaiveDate::from_ymd_opt(9999, 12, 31).unwrap()
            - NaiveDate::from_ymd_opt(2000, 1, 1).unwrap())
        .num_days()
            * DAY_MICROS;
        assert_eq!(bucket(last), "9999-10-01");
        assert_eq!(bucket(last + 1), "");
        assert!(typed_date(&[0, 1], Wire::Date).is_err());
        assert!(typed_date(&i32::MAX.to_be_bytes(), Wire::Date)
            .unwrap()
            .is_none());
    }

    #[test]
    fn text_dates_require_real_days_and_the_sql_grammar() {
        let key: Key = serde_json::from_value(json!({
            "kind":"day_first","order":"mdy","column":{"id":"d","type":"TEXT"},"grain":"month"
        }))
        .unwrap();
        let bucket = |v: &str| spelling(v.as_bytes(), &key, key.wire().unwrap()).unwrap();
        assert_eq!(bucket("2/29/2024 7:00 PM"), "2024-02-01");
        assert_eq!(bucket("12.01.2023"), "2023-12-01");
        for value in [
            "29/02/2024",
            "2/29/2023",
            "2-1-2024Z",
            "2-1-2024T123456789012345",
        ] {
            assert_eq!(bucket(value), "");
        }
        assert_eq!(
            day_first("29/02/2024", DateOrder::Dmy),
            iso_day("2024/02/29")
        );
        assert!(iso_day("2024-02-29").is_some());
        for value in ["2024-2-29", "2021/02/29", "0000-01-01"] {
            assert!(iso_day(value).is_none());
        }
    }

    #[test]
    fn merge_spellings_after_totals_and_keep_union_of_rankings() {
        assert_eq!(ascii_fold("  WEST\t  Hill\n "), "west hill");
        let names = ["", "Québec", "québec", " West  Hill ", "B", "A", "Z"].map(String::from);
        let keys = ["", "québec", "québec", "west hill", "b", "a", "z"].map(String::from);
        let codes = vec![0, 1, 2, 2, 3, 4, 5, 6];
        let totals = [false, false, true, false, false, false, false, true];
        let top = Rank {
            by: By::N,
            limit: 4,
        };
        let last = Rank {
            by: By::Key,
            limit: 2,
        };
        let output = group_codes(codes, &names, &keys, &totals, &[top, last]).unwrap();
        let rows = output.as_array().unwrap();
        assert_eq!(rows.len(), 6);
        assert_eq!(rows[0]["raw"], "");
        assert_eq!(
            rows[3],
            json!({
                "key":"québec", "label":"Québec", "raw":"Québec", "spellings":2,
                "n":2, "nx":1, "groups":6, "measures":[]
            })
        );
        assert_eq!(rows[4]["label"], "West  Hill");
        assert_eq!(rows[5]["n"], 0);
        assert_eq!(rows[5]["nx"], 1);
        let top = Rank {
            by: By::N,
            limit: 1,
        };
        let result = group_codes(vec![4, 5], &names, &keys, &[], &[top]).unwrap();
        assert_eq!(result[0]["key"], "a");
        assert_eq!(result[0]["groups"], 2);
        let top = Rank {
            by: By::N,
            limit: 1,
        };
        assert_eq!(
            group_codes(vec![], &names, &keys, &[], &[top]).unwrap(),
            json!([])
        );
    }
}
