//! One independent, read-only connection to the local database of a live
//! snapshot reader. There are no configurable SQL fragments in the protocol.
use crate::{
    profile::{self, Sample},
    valid_column, valid_table, Error, Result, MAX_TRANSFER,
};
use futures_util::TryStreamExt;
use serde::Deserialize;
use serde_json::Value;
use std::{
    io,
    net::IpAddr,
    pin::Pin,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
    task::{Context, Poll},
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    net::TcpStream,
    runtime::{Builder, Runtime},
};
use tokio_postgres::{config::SslMode, types::Type, Client, Config, NoTls};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Connection {
    host: IpAddr,
    port: u16,
    user: String,
    password: String,
    database: String,
}

// Stop at the wire, before decoding large cells or reserving a whole frame.
// Count protocol overhead, the sample, COPY and any label lookups alike.
struct BoundedStream<T>(T, Arc<AtomicUsize>);
impl<T: AsyncRead + Unpin> AsyncRead for BoundedStream<T> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let left = MAX_TRANSFER.saturating_sub(self.1.load(Ordering::Relaxed));
        if left == 0 && buf.remaining() > 0 {
            return Poll::Ready(Err(io::ErrorKind::InvalidData.into()));
        }
        let before = buf.filled().len();
        // Narrow the final syscall itself. No part of a packet beyond the
        // allowance should cross into the helper, even to be discarded.
        let result = if buf.remaining() <= left {
            Pin::new(&mut self.0).poll_read(cx, buf)
        } else {
            let mut tail = ReadBuf::new(buf.initialize_unfilled_to(left));
            let result = Pin::new(&mut self.0).poll_read(cx, &mut tail);
            let n = tail.filled().len();
            buf.advance(n);
            result
        };
        self.1
            .fetch_add(buf.filled().len() - before, Ordering::Relaxed);
        result
    }
}
impl<T: AsyncWrite + Unpin> AsyncWrite for BoundedStream<T> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        b: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.0).poll_write(cx, b)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.0).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.0).poll_shutdown(cx)
    }
}

impl From<tokio_postgres::Error> for Error {
    fn from(error: tokio_postgres::Error) -> Self {
        match error.code().map(|c| c.code()) {
            Some("57014") => Error::Timeout,
            _ => Error::Database,
        }
    }
}

pub struct Database {
    rt: Runtime,
    client: Client,
    bytes: Arc<AtomicUsize>,
}

impl Database {
    pub fn connect(settings: Connection) -> Result<Self> {
        if !settings.host.is_loopback() || settings.port == 0 {
            return Err(Error::Unsupported);
        }
        let rt = Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|_| Error::Database)?;
        let bytes = Arc::new(AtomicUsize::new(0));
        let client = rt.block_on(async {
            let stream = TcpStream::connect((settings.host, settings.port)).await.map_err(|_| Error::Database)?;
            stream.set_nodelay(true).map_err(|_| Error::Database)?;
            let (client, conn) = Config::new()
                .user(settings.user)
                .password(settings.password)
                .dbname(settings.database)
                .ssl_mode(SslMode::Disable)
                .application_name("canquery-charts")
                .options("-c default_transaction_read_only=on -c statement_timeout=6000 -c client_connection_check_interval=1000")
                .connect_raw(BoundedStream(stream, bytes.clone()), NoTls).await?;
            tokio::spawn(conn);
            // Unknown locale rules and non-UTF8 installations stay on SQL.
            let row = client.query_one("SELECT current_setting('transaction_read_only') = 'on'
                AND current_setting('server_encoding') = 'UTF8'
                AND current_setting('server_version_num')::int BETWEEN 160000 AND 169999
                AND datlocprovider = 'c' AND lower(replace(datctype, '-', '')) IN ('en_us.utf8','c.utf8','c','posix')
                FROM pg_catalog.pg_database WHERE datname = current_database()", &[]).await?;
            if !row.try_get::<_,bool>(0)? { return Err(Error::Unsupported); }
            Ok::<_,Error>(client)
        })?;
        Ok(Self { rt, client, bytes })
    }

    pub fn received(&self) -> usize {
        self.bytes.load(Ordering::Relaxed)
    }

    pub fn begin(&mut self, key: &str, timeout_ms: u32) -> Result<()> {
        self.bytes.store(0, Ordering::Relaxed);
        let client = &self.client;
        self.rt.block_on(async {
            client.batch_execute(&format!("BEGIN READ ONLY; SET LOCAL jit=off; SET LOCAL work_mem='32MB'; SET LOCAL statement_timeout={timeout_ms}")).await?;
            // The API holds the session lock throughout. Keep a transaction
            // lock as well in case its client is destroyed during a scan.
            let held = client.query_one("SELECT pg_try_advisory_xact_lock_shared(hashtext($1))", &[&key]).await?;
            if !held.try_get::<_,bool>(0)? { return Err(Error::Unsupported); }
            Ok(())
        })
    }

    pub fn commit(&mut self) -> Result<()> {
        self.rt.block_on(self.client.batch_execute("COMMIT"))?;
        Ok(())
    }

    pub fn copy(&mut self, sql: &str, mut sink: impl FnMut(&[u8]) -> Result<()>) -> Result<()> {
        self.rt.block_on(async {
            let mut stream = std::pin::pin!(self.client.copy_out(sql).await?);
            while let Some(chunk) = stream.try_next().await? {
                sink(&chunk)?;
            }
            Ok(())
        })
    }

    // Use PostgreSQL's own case and space rules for non-ASCII spellings.
    // Work on distinct labels in bounded groups, never once per source row.
    pub fn fold(&mut self, labels: &[&str]) -> Result<Vec<String>> {
        if labels.len() > 2048 {
            return Err(Error::Limit);
        }
        let stmt = "SELECT lower(regexp_replace(btrim(translate(label,$2,$3)),' +',' ','g'))
                    FROM unnest($1::text[]) WITH ORDINALITY AS v(label,i) ORDER BY i";
        let from = "\u{a0}\u{202f}\u{2009}\u{2007}\t\n\r\u{2212}";
        let rows = self
            .rt
            .block_on(self.client.query(stmt, &[&labels, &from, &"       -"]))?;
        rows.into_iter().map(|row| Ok(row.try_get(0)?)).collect()
    }

    pub fn profile(&mut self, input: Value) -> Result<Value> {
        let req: Profile = serde_json::from_value(input).map_err(|_| Error::Invalid)?;
        let (sql, values) = req.statement()?;
        let mut sample = Sample::new(
            req.columns.len(),
            (*values.last().ok_or(Error::Invalid)?) as usize,
        );
        self.rt.block_on(async {
            let params = values.iter().map(|v| (v, Type::INT8));
            let mut stream = std::pin::pin!(self.client.query_typed_raw(&sql, params).await?);
            while let Some(row) = stream.try_next().await? {
                let id = match *row.columns()[0].type_() {
                    Type::INT8 => row.try_get::<_, i64>(0)?,
                    Type::INT4 => i64::from(row.try_get::<_, i32>(0)?),
                    _ => return Err(Error::Unsupported),
                };
                if !(1..=9_007_199_254_740_991).contains(&id) {
                    return Err(Error::Unsupported);
                }
                sample.ids.push(id);
                for (i, col) in sample.raw.iter_mut().enumerate() {
                    let value = row.try_get::<_, Option<&str>>(i + 1)?;
                    col.push(value.unwrap_or_default().to_owned());
                }
            }
            Ok::<_, Error>(())
        })?;
        Ok(profile::run(&req.columns, &req.names, &req.plan, sample))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    table: String,
    columns: Vec<Value>,
    names: Vec<Value>,
    plan: Value,
}

impl Profile {
    // Keep this in step with samplePlan and chartQueries.buildSampleSql.
    // Only quoted column names and immutable store identifiers enter SQL.
    fn statement(&self) -> Result<(String, Vec<i64>)> {
        let n = self.columns.len();
        let plan = &self.plan;
        let int = |key: &str| plan[key].as_i64().ok_or(Error::Invalid);
        let target = int("target")?;
        if !(1..=120).contains(&n)
            || self.names.len() != n
            || !valid_table(&self.table)
            || !(1..=20000).contains(&target)
            || n * target as usize > 240000
            || int("textCut")? != 120
        {
            return Err(Error::Unsupported);
        }
        let mut text = String::from("SELECT \"_id\"");
        for c in &self.columns {
            let id = c["id"]
                .as_str()
                .filter(|id| valid_column(id))
                .ok_or(Error::Invalid)?;
            match c["type"].as_str() {
                Some("TEXT") => text.push_str(&format!(", left(\"{id}\", 121)")),
                Some("INTEGER" | "NUMERIC" | "DATE" | "TIMESTAMPTZ") => {
                    text.push_str(&format!(", \"{id}\"::text"))
                }
                _ => return Err(Error::Unsupported),
            }
        }
        text.push_str(&format!(" FROM store.\"{}\"", self.table));
        let values = if plan["complete"] == true || plan["rows"].is_null() {
            text.push_str(" ORDER BY \"_id\" LIMIT $1");
            vec![target]
        } else {
            let tail = int("rows")?
                .checked_sub(int("tail")?)
                .ok_or(Error::Invalid)?;
            text.push_str(" WHERE \"_id\" <= $1 OR \"_id\" > $2 OR ((\"_id\" * 2654435761) % 4294967296) < $3 ORDER BY \"_id\" LIMIT $4");
            vec![int("head")?, tail, int("threshold")?, (target * 5 + 3) / 4]
        };
        Ok((text, values))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;

    #[test]
    fn final_read_stops_at_the_allowance() {
        let bytes = Arc::new(AtomicUsize::new(MAX_TRANSFER - 3));
        let mut stream = BoundedStream(&b"abcdef"[..], bytes.clone());
        let mut out = [0; 16];
        Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(async {
                assert_eq!(stream.read(&mut out).await.unwrap(), 3);
                assert_eq!(&out[..3], b"abc");
                assert_eq!(bytes.load(Ordering::Relaxed), MAX_TRANSFER);
                assert!(stream.read(&mut out).await.is_err());
                assert_eq!(stream.0, b"def");
            });
    }
}
