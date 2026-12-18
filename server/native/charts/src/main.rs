//! Optional single-request-at-a-time engine for CanQuery's automatic charts.
//! The parent owns the snapshot, cache, selection rules and request deadlines.
//! Private framed pipes carry typed plans and results. There is no listener.
mod aggregate;
mod columns;
mod database;
mod groups;
mod numbers;
mod periods;
mod profile;
mod scan;
mod tokens;
mod vocab;

use database::{Connection, Database};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, BufReader, Read, Write};

const MAX_REQUEST: usize = 1024 * 1024;
const MAX_REPLY: usize = 4 * 1024 * 1024;
const MAX_TRANSFER: usize = 64 * 1024 * 1024;

#[derive(Debug)]
enum Error {
    Invalid,
    Unsupported,
    Limit,
    Timeout,
    Database,
}

type Result<T> = std::result::Result<T, Error>;

fn valid_table(name: &str) -> bool {
    name.len() <= 63
        && name.strip_prefix("r_").is_some_and(|id| {
            !id.is_empty()
                && id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f' | b'_'))
        })
}

fn valid_column(id: &str) -> bool {
    !id.is_empty() && id.len() <= 63 && id != "_id" && !id.contains(['"', '\0'])
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Request {
    op: String,
    snapshot_key: String,
    timeout_ms: u32,
    plan: Value,
}

fn execute(db: &mut Database, request: Request) -> Result<Value> {
    let max = match request.op.as_str() {
        "profile" => 6000,
        "counts" => 10000,
        _ => return Err(Error::Invalid),
    };
    if !(1..=max).contains(&request.timeout_ms)
        || !request.snapshot_key.starts_with("canquery-snapshot:")
        || request.snapshot_key.len() > 4096
    {
        return Err(Error::Invalid);
    }
    db.begin(&request.snapshot_key, request.timeout_ms)?;
    let result = if request.op == "profile" {
        db.profile(request.plan)?
    } else {
        aggregate::run(db, request.plan)?
    };
    db.commit()?;
    Ok(result)
}

// Keep even malformed frames bounded. stdin is the only source of credentials.
fn read_frame<R: Read, T: serde::de::DeserializeOwned>(reader: &mut R) -> Option<T> {
    let mut header = [0; 4];
    reader.read_exact(&mut header).ok()?;
    let size = u32::from_be_bytes(header) as usize;
    if !(1..=MAX_REQUEST).contains(&size) {
        return None;
    }
    let mut frame = vec![0; size];
    reader.read_exact(&mut frame).ok()?;
    serde_json::from_slice(&frame).ok()
}

fn reply(value: &Value) -> io::Result<bool> {
    let payload = serde_json::to_vec(value)?;
    let fits = payload.len() <= MAX_REPLY;
    let data = if fits {
        payload.as_slice()
    } else {
        br#"{"version":1,"error":"limit"}"#
    };
    let mut output = io::stdout().lock();
    output.write_all(&(data.len() as u32).to_be_bytes())?;
    output.write_all(data)?;
    output.flush()?;
    Ok(fits)
}

fn limit_memory() -> bool {
    let bytes = 384 * 1024 * 1024;
    let limit = libc::rlimit {
        rlim_cur: bytes,
        rlim_max: bytes,
    };
    // SAFETY: the pointer is to an initialized rlimit for the duration of
    // the call. This changes only this process, prior to creating threads.
    unsafe { libc::setrlimit(libc::RLIMIT_AS, &limit) == 0 }
}

fn peak_kib() -> Option<u64> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    status
        .lines()
        .find_map(|line| line.strip_prefix("VmHWM:"))?
        .split_whitespace()
        .next()?
        .parse()
        .ok()
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("canquery-charts 1");
        return;
    }
    if !limit_memory() {
        std::process::exit(1);
    }
    let mut input = BufReader::new(io::stdin().lock());
    let Some(credentials): Option<Connection> = read_frame(&mut input) else {
        return;
    };
    let Ok(mut db) = Database::connect(credentials) else {
        return;
    };
    while let Some(request) = read_frame(&mut input) {
        match execute(&mut db, request) {
            Ok(data) => {
                if !reply(
                    &json!({"version":1, "data":data,"bytes":db.received(),"peakKiB":peak_kib()}),
                )
                .unwrap_or(false)
                {
                    break;
                }
            }
            Err(err) => {
                // Closing the connection also cancels a partial COPY and
                // drops its transaction lock. Never reuse a failed session.
                let kind = match err {
                    Error::Timeout => "timeout",
                    Error::Limit => "limit",
                    _ if db.received() >= MAX_TRANSFER => "limit",
                    Error::Unsupported => "unsupported",
                    _ => "failed",
                };
                let _ = reply(&json!({"version":1,"error":kind}));
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_snapshot_identifiers() {
        assert!(valid_table("r_76f4_143"));
        assert!(valid_column("Province d’origine"));
        for name in ["", "r_", "catalog", "store.r_a", "r_x", "r_a\n", "r_a;"] {
            assert!(!valid_table(name));
        }
        for id in ["", "_id", "foo\0", "foo\"x", &"É".repeat(32)] {
            assert!(!valid_column(id));
        }
    }
    #[test]
    fn invalid_frames_terminate() {
        for input in [
            vec![0, 0, 0, 0],
            vec![0, 0, 0, 1],
            vec![255; 4],
            vec![0, 0, 0, 1, 0],
        ] {
            assert!(read_frame::<_, Value>(&mut input.as_slice()).is_none());
        }
    }
}
