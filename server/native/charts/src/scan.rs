//! Read the count plan's columns in a single PostgreSQL binary COPY. Each
//! column stores one copy of each spelling and a compact code per row.
//! Null has code 0, distinct from empty text when testing total labels.
use crate::{
    aggregate::{Batch, Source},
    database::Database,
    valid_column, valid_table, Error, Result, MAX_TRANSFER,
};
use indexmap::IndexSet;
use std::collections::{BTreeMap, HashSet};

const MAX_ROWS: usize = 1_000_000;
const MAX_CELLS: usize = 16_000_000;
const MAX_COLUMNS: usize = 120;
// Leave room for the codes, distinct keys and Polars positions in the helper.
const MAX_DISTINCT: usize = 200_000;
const MAX_DICTIONARY_BYTES: usize = 16 * 1024 * 1024;
const HEADER: &[u8] = b"PGCOPY\n\xff\r\n\0\0\0\0\0\0\0\0\0";

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Wire {
    Category,
    Scalar,
    Date,
    Timestamp,
    IsoDay,
    DayFirst,
}

impl Wire {
    fn project(self, id: &str) -> String {
        // The limits are in characters, like chartQueries.js. A day-first
        // date can use 25 characters. Preserve a 26th to reject long input.
        match self {
            Self::Category => format!("left(\"{id}\", 200)"),
            Self::Scalar => format!("left(\"{id}\"::text, 801)"),
            Self::IsoDay => format!("left(btrim(\"{id}\"), 10)"),
            Self::DayFirst => format!("left(btrim(\"{id}\"), 26)"),
            Self::Date | Self::Timestamp => format!("\"{id}\""),
        }
    }
}

#[derive(Default)]
pub struct Column {
    pub codes: Vec<u32>,
    pub dictionary: IndexSet<Vec<u8>>,
}

#[derive(Default)]
pub struct Frame {
    fields: BTreeMap<(String, Wire), usize>,
    columns: Vec<Column>,
    excluded: HashSet<i64>,
    pub rows: usize,
    scanned: usize,
    distinct: usize,
    dictionary_bytes: usize,
}

impl Frame {
    fn add(&mut self, src: &Source, wire: Wire) -> Result<()> {
        if !valid_column(&src.id) {
            return Err(Error::Invalid);
        }
        let slot = self.fields.len();
        self.fields.entry((src.id.clone(), wire)).or_insert(slot);
        Ok(())
    }

    pub fn get(&self, src: &Source, wire: Wire) -> Result<&Column> {
        self.fields
            .get(&(src.id.clone(), wire))
            .map(|&i| &self.columns[i])
            .ok_or(Error::Invalid)
    }

    fn project(&mut self, plan: &Batch) -> Result<String> {
        if !valid_table(&plan.table_name) {
            return Err(Error::Invalid);
        }
        for set in &plan.sets {
            self.add(set.key.column(), set.key.wire()?)?;
        }
        for total in &plan.totals {
            self.add(&total.column, total.column.category())?;
        }
        // COPY cannot take bind parameters. Read IDs only when needed and
        // exclude matching rows here so no request values enter the SQL.
        self.excluded.extend(&plan.excluded);
        if self.fields.is_empty() || self.fields.len() > MAX_COLUMNS {
            return Err(Error::Limit);
        }
        let mut columns = vec![String::new(); self.fields.len()];
        for ((id, wire), i) in &self.fields {
            columns[*i] = wire.project(id);
        }
        self.columns = (0..columns.len()).map(|_| Column::default()).collect();
        if !self.excluded.is_empty() {
            columns.push("\"_id\"::bigint".to_owned());
        }
        Ok(format!(
            "COPY (SELECT {} FROM store.\"{}\") TO STDOUT (FORMAT BINARY)",
            columns.join(", "),
            plan.table_name
        ))
    }

    fn push(&mut self, fields: &[Option<&[u8]>]) -> Result<()> {
        self.scanned += 1;
        if self.scanned > MAX_ROWS || self.scanned * fields.len() > MAX_CELLS {
            return Err(Error::Limit);
        }
        if !self.excluded.is_empty() {
            let Some(id) = fields[self.columns.len()] else {
                return Ok(());
            };
            let id = i64::from_be_bytes(id.try_into().map_err(|_| Error::Invalid)?);
            if self.excluded.contains(&id) {
                return Ok(());
            }
        }
        for (col, raw) in self.columns.iter_mut().zip(fields) {
            let code = match raw {
                None => 0,
                Some(bytes) => {
                    if let Some(i) = col.dictionary.get_index_of(*bytes) {
                        i as u32 + 1
                    } else {
                        self.distinct += 1;
                        self.dictionary_bytes += bytes.len();
                        if self.distinct > MAX_DISTINCT
                            || self.dictionary_bytes > MAX_DICTIONARY_BYTES
                        {
                            return Err(Error::Limit);
                        }
                        col.dictionary.insert(bytes.to_vec());
                        col.dictionary.len() as u32
                    }
                }
            };
            col.codes.push(code);
        }
        self.rows += 1;
        Ok(())
    }

    // Parse complete rows only. A COPY chunk can split a header, field or row.
    fn records(&mut self, mut bytes: &[u8], end: &mut bool) -> Result<usize> {
        let total = bytes.len();
        let width = self.columns.len() + usize::from(!self.excluded.is_empty());
        let mut fields = [None; MAX_COLUMNS + 1];
        while bytes.len() >= 2 {
            let n = i16::from_be_bytes([bytes[0], bytes[1]]);
            if n == -1 {
                if bytes.len() != 2 {
                    return Err(Error::Invalid);
                }
                *end = true;
                return Ok(total);
            }
            if n as usize != width {
                return Err(Error::Invalid);
            }
            let mut at = 2;
            for value in &mut fields[..width] {
                if at + 4 > bytes.len() {
                    return Ok(total - bytes.len());
                }
                let len =
                    i32::from_be_bytes(bytes[at..at + 4].try_into().map_err(|_| Error::Invalid)?);
                at += 4;
                if len == -1 {
                    *value = None;
                    continue;
                }
                // Category text fits 200 four-byte characters. Longer
                // non-text values would lose information in our projection.
                if len < 0 {
                    return Err(Error::Invalid);
                }
                if len > 800 {
                    return Err(Error::Limit);
                }
                let next = at + len as usize;
                if next > bytes.len() {
                    return Ok(total - bytes.len());
                }
                *value = Some(&bytes[at..next]);
                at = next;
            }
            self.push(&fields[..width])?;
            bytes = &bytes[at..];
        }
        Ok(total - bytes.len())
    }
}

#[derive(Default)]
struct Decoder {
    frame: Frame,
    received: usize,
    header: bool,
    end: bool,
    partial: Vec<u8>,
}

impl Decoder {
    fn feed(&mut self, chunk: &[u8]) -> Result<()> {
        if self.end && !chunk.is_empty() {
            return Err(Error::Invalid);
        }
        self.received += chunk.len();
        if self.received > MAX_TRANSFER {
            return Err(Error::Limit);
        }
        let buffered = !self.partial.is_empty();
        let mut bytes = if buffered {
            self.partial.extend_from_slice(chunk);
            self.partial.as_slice()
        } else {
            chunk
        };
        if !self.header {
            if bytes.len() < HEADER.len() {
                if !buffered {
                    self.partial.extend_from_slice(chunk);
                }
                return Ok(());
            }
            bytes = bytes.strip_prefix(HEADER).ok_or(Error::Invalid)?;
            self.header = true;
        }
        let n = self.frame.records(bytes, &mut self.end)?;
        let left = bytes.len() - n;
        if buffered {
            self.partial.drain(..self.partial.len() - left);
        } else if left > 0 {
            self.partial.extend_from_slice(&chunk[chunk.len() - left..]);
        }
        Ok(())
    }

    fn finish(self) -> Result<Frame> {
        if !self.header || !self.end || !self.partial.is_empty() {
            return Err(Error::Invalid);
        }
        Ok(self.frame)
    }
}

pub fn read(db: &mut Database, plan: &Batch) -> Result<Frame> {
    let mut decoder = Decoder::default();
    let sql = decoder.frame.project(plan)?;
    db.copy(&sql, |chunk| decoder.feed(chunk))?;
    decoder.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture() -> Vec<u8> {
        let mut data = b"PGCOPY\n\xff\r\n\0".to_vec();
        data.extend_from_slice(&[0; 8]);
        for value in [Some("A"), None, Some(""), Some("A"), Some("Québec")] {
            data.extend_from_slice(&1_i16.to_be_bytes());
            data.extend_from_slice(&value.map_or(-1, |s| s.len() as i32).to_be_bytes());
            if let Some(v) = value {
                data.extend_from_slice(v.as_bytes());
            }
        }
        data.extend_from_slice(&(-1_i16).to_be_bytes());
        data
    }

    fn decoder() -> Decoder {
        let mut decoder = Decoder::default();
        decoder.frame.columns.push(Column::default());
        decoder
    }

    #[test]
    fn split_copy_at_every_byte_boundary() {
        let bytes = fixture();
        for split in 0..=bytes.len() {
            let mut copy = decoder();
            copy.feed(&bytes[..split]).unwrap();
            copy.feed(&bytes[split..]).unwrap();
            let frame = copy.finish().unwrap();
            assert_eq!(frame.rows, 5);
            assert_eq!(frame.columns[0].codes, [1, 0, 2, 1, 3]);
            assert_eq!(frame.columns[0].dictionary[2], "Québec".as_bytes());
        }
        let mut copy = decoder();
        for chunk in bytes.chunks(1) {
            copy.feed(chunk).unwrap();
        }
        assert_eq!(copy.finish().unwrap().rows, 5);
    }

    #[test]
    fn invalid_truncated_or_trailing_copy_rejected() {
        let bytes = fixture();
        for end in 0..bytes.len() {
            let mut copy = decoder();
            copy.feed(&bytes[..end]).unwrap();
            assert!(copy.finish().is_err());
        }
        for (at, byte) in [(0, 0), (14, 1), (20, 2), (21, 0xff)] {
            let mut malformed = bytes.clone();
            malformed[at] = byte;
            assert!(decoder().feed(&malformed).is_err());
        }
        let mut copy = decoder();
        copy.feed(&bytes).unwrap();
        assert!(copy.feed(&[0]).is_err());
        assert!(decoder().feed(&[&bytes[..], &[0]].concat()).is_err());
    }

    #[test]
    fn projection_quotes_identifiers_and_excludes_ids_outside_sql() {
        let mut plan: Batch = serde_json::from_value(json!({
            "tableName":"r_a_124", "excluded":[178983], "measures": [], "totals": [],
            "sets":[{"key":{"kind":"category","column":{"type":"TEXT","id":"nom complet"}}, "rank":[{"by":"n", "limit":2}]}]
        })).unwrap();
        let mut frame = Frame::default();
        let sql = frame.project(&plan).unwrap();
        assert!(sql.contains(r#"left("nom complet", 200)"#));
        assert!(sql.contains(r#""_id"::bigint"#));
        assert!(!sql.contains("178983"));
        frame
            .push(&[Some(b"ignored"), Some(&178983_i64.to_be_bytes())])
            .unwrap();
        frame
            .push(&[Some(b"live"), Some(&178984_i64.to_be_bytes())])
            .unwrap();
        assert_eq!(frame.scanned, 2);
        assert_eq!(frame.rows, 1);
        assert_eq!(frame.columns[0].dictionary[0], b"live");
        plan.table_name = "r_a\";".into();
        assert!(Frame::default().project(&plan).is_err());
        plan.table_name = "r_a".into();
        plan.totals = serde_json::from_value(
            json!([{"column":{"type":"TEXT","id":"a\"b"},"labels":["all"]}]),
        )
        .unwrap();
        assert!(Frame::default().project(&plan).is_err());
    }

    #[test]
    fn all_budget_crossings_reject_the_current_row() {
        let mut frame = decoder().frame;
        frame.scanned = MAX_ROWS;
        assert!(matches!(frame.push(&[None]), Err(Error::Limit)));
        frame.scanned = MAX_CELLS / 20;
        assert!(matches!(frame.push(&[None; 20]), Err(Error::Limit)));
        frame.scanned = 0;
        frame.distinct = MAX_DISTINCT;
        assert!(matches!(frame.push(&[Some(b"A")]), Err(Error::Limit)));
        frame.distinct = 0;
        frame.dictionary_bytes = MAX_DICTIONARY_BYTES;
        assert!(matches!(frame.push(&[Some(b"A")]), Err(Error::Limit)));
        let mut copy = decoder();
        copy.received = MAX_TRANSFER;
        assert!(matches!(copy.feed(&[0]), Err(Error::Limit)));
        let mut copy = decoder();
        copy.feed(HEADER).unwrap();
        copy.feed(&1_i16.to_be_bytes()).unwrap();
        assert!(matches!(
            copy.feed(&801_i32.to_be_bytes()),
            Err(Error::Limit)
        ));
    }
}
