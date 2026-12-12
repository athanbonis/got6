// The app's log file: its own events and the server's output, with sign-in keys taken out.
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const FILE_NAME: &str = "got6.log";
const OLD_NAME: &str = "got6.old.log";
const MAX_BYTES: u64 = 5 * 1024 * 1024;

pub struct Log {
    dir: PathBuf,
    file: Mutex<Option<(File, u64)>>,
}

impl Log {
    // Never fails: without a writable folder the app runs without a log.
    pub fn open(dir: PathBuf) -> Log {
        let log = Log { dir, file: Mutex::new(None) };
        let _ = fs::create_dir_all(&log.dir);
        *log.file.lock().unwrap_or_else(|e| e.into_inner()) = log.fresh_file();
        log
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn line(&self, source: &str, text: &str) {
        let entry = format!("{} [{source}] {}\n", timestamp(now_secs()), redact(text));
        let mut slot = self.file.lock().unwrap_or_else(|e| e.into_inner());
        if slot.as_ref().is_some_and(|(_, size)| *size >= MAX_BYTES) {
            *slot = None;
            *slot = self.fresh_file();
        }
        if let Some((file, size)) = slot.as_mut() {
            if file.write_all(entry.as_bytes()).is_ok() {
                *size += entry.len() as u64;
            }
        }
    }

    // A full log moves aside to got6.old.log, so at most two files are kept.
    fn fresh_file(&self) -> Option<(File, u64)> {
        let path = self.dir.join(FILE_NAME);
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let size = if size >= MAX_BYTES {
            let _ = fs::rename(&path, self.dir.join(OLD_NAME));
            0
        } else {
            size
        };
        let file = OpenOptions::new().create(true).append(true).open(&path).ok()?;
        Some((file, size))
    }
}

// The server prints its sign-in link; the key in it must not reach the log.
pub fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("key=") {
        let (before, after) = rest.split_at(at + 4);
        out.push_str(before);
        let end = after.find(|c: char| c.is_whitespace() || c == '&' || c == '#').unwrap_or(after.len());
        if end > 0 {
            out.push_str("[hidden]");
        }
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

// UTC, as YYYY-MM-DD HH:MM:SS, without a date crate.
pub fn timestamp(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}", rem / 3600, (rem % 3600) / 60, rem % 60)
}

// Howard Hinnant's days-to-date algorithm.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_sign_in_keys() {
        assert_eq!(
            redact("Got6 is running at http://127.0.0.1:4517/?key=abc123 now"),
            "Got6 is running at http://127.0.0.1:4517/?key=[hidden] now"
        );
        assert_eq!(redact("a?key=x&b=1 and key=y"), "a?key=[hidden]&b=1 and key=[hidden]");
        assert_eq!(redact("no secrets here"), "no secrets here");
        assert_eq!(redact("empty key="), "empty key=");
    }

    #[test]
    fn formats_utc_time() {
        assert_eq!(timestamp(0), "1970-01-01 00:00:00");
        assert_eq!(timestamp(951_782_400), "2000-02-29 00:00:00");
        assert_eq!(timestamp(1_796_137_199), "2026-12-01 14:59:59");
    }

    #[test]
    fn writes_and_moves_a_full_log_aside() {
        let dir = std::env::temp_dir().join(format!("got6-log-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), vec![b'x'; MAX_BYTES as usize]).unwrap();
        let log = Log::open(dir.clone());
        log.line("app", "hello key=secret");
        let text = fs::read_to_string(dir.join(FILE_NAME)).unwrap();
        assert!(text.ends_with("[app] hello key=[hidden]\n"));
        assert_eq!(fs::metadata(dir.join(OLD_NAME)).unwrap().len(), MAX_BYTES);
        let _ = fs::remove_dir_all(&dir);
    }
}
