use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// Maximum active `diag.log` size before single-generation rotation to `diag.log.1` (1 MiB).
pub const DEFAULT_MAX_LOG_BYTES: u64 = 1024 * 1024;

pub struct DiagLogger {
    path: PathBuf,
    max_bytes: u64,
    lock: Mutex<()>,
}

impl DiagLogger {
    pub fn new(path: PathBuf) -> Self {
        Self::with_max_bytes(path, DEFAULT_MAX_LOG_BYTES)
    }

    pub fn with_max_bytes(path: PathBuf, max_bytes: u64) -> Self {
        Self {
            path,
            max_bytes: max_bytes.max(64),
            lock: Mutex::new(()),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn rotated_path(&self) -> PathBuf {
        let mut os = self.path.as_os_str().to_os_string();
        os.push(".1");
        PathBuf::from(os)
    }

    pub fn max_bytes(&self) -> u64 {
        self.max_bytes
    }

    pub fn log(&self, msg: &str) {
        let _ = self.try_log(msg);
    }

    pub fn try_log(&self, msg: &str) -> std::io::Result<()> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let unix_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let sanitized = msg.replace(['\r', '\n'], " ");
        let line = format!("{unix_ms} {sanitized}\n");

        self.rotate_if_needed(line.len() as u64)?;

        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)?;
        file.write_all(line.as_bytes())?;
        Ok(())
    }

    fn rotate_if_needed(&self, incoming_bytes: u64) -> std::io::Result<()> {
        let current_len = match fs::metadata(&self.path) {
            Ok(meta) => meta.len(),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(err) => return Err(err),
        };

        if current_len > 0 && current_len.saturating_add(incoming_bytes) > self.max_bytes {
            let backup = self.rotated_path();
            if backup.exists() {
                let _ = fs::remove_file(&backup);
            }
            if let Err(_) = fs::rename(&self.path, &backup) {
                // Fallback if another handle briefly prevents rename: truncate in place.
                let _ = OpenOptions::new()
                    .write(true)
                    .truncate(true)
                    .open(&self.path);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_timestamped_line() {
        let dir = std::env::temp_dir().join(format!(
            "dorami-diag-test-{}",
            std::process::id()
        ));
        let log_path = dir.join("diag.log");
        let _ = fs::remove_dir_all(&dir);

        let logger = DiagLogger::new(log_path.clone());
        logger.try_log("hello\nworld").expect("log write");

        let content = fs::read_to_string(&log_path).expect("read log");
        let line = content.lines().next().expect("line");
        let (ts, msg) = line.split_once(' ').expect("space separator");
        assert!(ts.parse::<u128>().is_ok());
        assert_eq!(msg, "hello world");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rotates_to_backup_when_exceeding_max_bytes() {
        let dir = std::env::temp_dir().join(format!(
            "dorami-diag-rot-test-{}",
            std::process::id()
        ));
        let log_path = dir.join("diag.log");
        let _ = fs::remove_dir_all(&dir);

        let logger = DiagLogger::with_max_bytes(log_path.clone(), 120);
        for i in 0..8 {
            logger
                .try_log(&format!("entry-{i}-padding-0123456789"))
                .expect("log write");
        }

        let backup = logger.rotated_path();
        assert!(backup.exists(), "expected rotated diag.log.1");
        let active_len = fs::metadata(&log_path).expect("active meta").len();
        let backup_len = fs::metadata(&backup).expect("backup meta").len();
        assert!(active_len <= 120, "active log exceeded cap: {active_len}");
        assert!(backup_len <= 120, "backup log exceeded cap: {backup_len}");

        let active_text = fs::read_to_string(&log_path).expect("read active");
        assert!(active_text.contains("entry-7-padding-0123456789"));

        let _ = fs::remove_dir_all(&dir);
    }
}
