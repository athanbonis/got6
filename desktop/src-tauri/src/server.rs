// Finds or starts the local Got6 server: the one bundled with the app (its own Node and build), or in a dev
// build without the bundle, the `got6` command on PATH.
use crate::applog::Log;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

const URL_PREFIX: &str = "http://127.0.0.1:";
const START_TIMEOUT: Duration = Duration::from_secs(90);
const STOP_TIMEOUT: Duration = Duration::from_secs(5);
#[cfg(not(windows))]
const SHELL_PATH_TIMEOUT: Duration = Duration::from_secs(10);
// Tells the server it came with the app, so `got6 update` points to the app's menu instead.
const BUNDLED_ENV: &str = "GOT6_BUNDLED";

pub enum Launch {
    // The app's Node sidecar running the bundled build.
    Bundled { node: PathBuf, main: PathBuf, path: Option<OsString> },
    // Dev fallback: `got6` on PATH.
    OnPath,
}

impl Launch {
    // The bundle, when both its Node and its build are there.
    pub fn find(resource_dir: Option<PathBuf>) -> Launch {
        let node = std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join(sidecar_name())));
        let main = resource_dir.map(|dir| bundled_main(&dir));
        match (node, main) {
            (Some(node), Some(main)) if node.is_file() && main.is_file() => Launch::Bundled { node, main, path: login_path() },
            _ => Launch::OnPath,
        }
    }

    pub fn describe(&self) -> String {
        match self {
            Launch::Bundled { node, main, .. } => format!("bundled: {} {}", node.display(), main.display()),
            Launch::OnPath => "got6 on PATH (dev fallback)".to_string(),
        }
    }

    // The PATH the server gets, for checks that must see what it sees.
    pub fn path_env(&self) -> Option<OsString> {
        match self {
            Launch::Bundled { path: Some(path), .. } => Some(path.clone()),
            _ => std::env::var_os("PATH"),
        }
    }

    fn command(&self, args: &[&str]) -> Command {
        match self {
            Launch::Bundled { node, main, path } => {
                let mut command = Command::new(node);
                command.arg(main).args(args).env(BUNDLED_ENV, "1");
                if let Some(path) = path {
                    command.env("PATH", path);
                }
                no_window(&mut command);
                command
            }
            Launch::OnPath => on_path(args),
        }
    }
}

pub fn bundled_main(resource_dir: &Path) -> PathBuf {
    resource_dir.join("got6").join("dist").join("server").join("main.js")
}

// Tauri puts the sidecar (binaries/got6-node-<target>) next to the app's executable, without the target.
fn sidecar_name() -> &'static str {
    if cfg!(windows) {
        "got6-node.exe"
    } else {
        "got6-node"
    }
}

// A server this app started. Closing its stdin makes it exit (it runs with --exit-with-stdin).
pub struct Owned {
    child: Child,
    stdin: Option<ChildStdin>,
    stopping: Arc<AtomicBool>,
}

impl Owned {
    pub fn stop(mut self) {
        self.stopping.store(true, Ordering::SeqCst);
        drop(self.stdin.take());
        let deadline = Instant::now() + STOP_TIMEOUT;
        while Instant::now() < deadline {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
        kill_tree(&mut self.child);
    }
}

pub fn find_url(line: &str) -> Option<String> {
    let start = line.find(URL_PREFIX)?;
    let url: String = line[start..].chars().take_while(|c| !c.is_whitespace()).collect();
    if url.contains("?key=") {
        Some(url)
    } else {
        None
    }
}

// Why connect gave no server.
#[derive(Debug, PartialEq, Eq)]
pub enum ConnectError {
    // A Got6 this app did not start (say, from a terminal). The app can't sign in to it: its sign-in link goes
    // only to whoever started it (docs/security.md).
    AlreadyRunning,
    Failed(String),
}

// What a server prints when it won't start because another one runs (alreadyRunningMessage in src/server/core/instance.ts).
const ALREADY_RUNNING: &str = "Got6 is already running.";

// A start that gave no URL: another Got6 is running, or a plain failure with the last lines printed.
pub fn start_failure(seen: &[String]) -> ConnectError {
    if seen.iter().any(|line| line.contains(ALREADY_RUNNING)) {
        return ConnectError::AlreadyRunning;
    }
    let tail = seen.iter().rev().take(5).rev().cloned().collect::<Vec<_>>().join("\n");
    ConnectError::Failed(format!("Got6 did not start.\n{tail}"))
}

// Starts a server and returns the URL to load. on_exit runs if that server stops on its own.
pub fn connect(launch: &Launch, log: Arc<Log>, on_exit: impl FnOnce() + Send + 'static) -> Result<(String, Owned), ConnectError> {
    log.line("app", &format!("Starting Got6 ({})", launch.describe()));
    let mut child = launch
        .command(&["--no-open", "--exit-with-stdin"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            ConnectError::Failed(match launch {
                Launch::Bundled { .. } => format!("Could not start Got6: {error}"),
                Launch::OnPath => format!("Could not run got6: {error}. Is it installed and on PATH?"),
            })
        })?;
    let stdin = child.stdin.take();
    let (tx, rx) = mpsc::channel::<String>();
    if let Some(out) = child.stdout.take() {
        pump(out, tx.clone());
    }
    if let Some(err) = child.stderr.take() {
        pump(err, tx.clone());
    }
    drop(tx);
    let stopping = Arc::new(AtomicBool::new(false));
    let deadline = Instant::now() + START_TIMEOUT;
    let mut seen: Vec<String> = Vec::new();
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(left) {
            Ok(line) => {
                log.line("server", &line);
                if let Some(url) = find_url(&line) {
                    watch(rx, log, stopping.clone(), on_exit);
                    return Ok((url, Owned { child, stdin, stopping }));
                }
                seen.push(line);
            }
            Err(_) => {
                let owned = Owned { child, stdin, stopping };
                owned.stop();
                let failure = start_failure(&seen);
                let note = if failure == ConnectError::AlreadyRunning { "Another Got6 is already running." } else { "Got6 did not start." };
                log.line("app", note);
                return Err(failure);
            }
        }
    }
}

// Logs the server's output. Both pipes closing means it exited; unless the app stopped it, that is a crash.
fn watch(rx: mpsc::Receiver<String>, log: Arc<Log>, stopping: Arc<AtomicBool>, on_exit: impl FnOnce() + Send + 'static) {
    thread::spawn(move || {
        for line in rx {
            log.line("server", &line);
        }
        if !stopping.load(Ordering::SeqCst) {
            log.line("app", "Got6 stopped on its own.");
            on_exit();
        }
    });
}

// Keeps reading so the server never blocks on a full pipe.
fn pump<R: Read + Send + 'static>(stream: R, tx: mpsc::Sender<String>) {
    thread::spawn(move || {
        for line in BufReader::new(stream).lines() {
            match line {
                Ok(line) => {
                    let _ = tx.send(line);
                }
                Err(_) => break,
            }
        }
    });
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
fn no_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn no_window(_command: &mut Command) {}

// Windows apps get the user's PATH from the system.
#[cfg(windows)]
fn login_path() -> Option<OsString> {
    None
}

// An app opened from the Dock or a menu has a bare PATH; the login shell's has claude, git and the rest.
#[cfg(not(windows))]
fn login_path() -> Option<OsString> {
    use std::os::unix::ffi::OsStringExt;
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string());
    let mut child = Command::new(shell)
        .args(["-l", "-c", "printf '%s' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = out.read_to_end(&mut bytes);
        let _ = tx.send(bytes);
    });
    let bytes = match rx.recv_timeout(SHELL_PATH_TIMEOUT) {
        Ok(bytes) => bytes,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
    };
    let _ = child.wait();
    let path = OsString::from_vec(bytes);
    if path.is_empty() {
        None
    } else {
        Some(path)
    }
}

// On Windows `got6` is an npm .cmd shim, so it runs through cmd.
#[cfg(windows)]
fn on_path(args: &[&str]) -> Command {
    let mut command = Command::new("cmd");
    command.args(["/D", "/C", "got6"]).args(args);
    no_window(&mut command);
    command
}

// A login shell, so PATH matches the terminal's when the app starts from the Dock or a menu.
#[cfg(not(windows))]
fn on_path(args: &[&str]) -> Command {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string());
    let mut command = Command::new(shell);
    command.args(["-l", "-c", "exec got6 \"$@\"", "got6"]).args(args);
    command
}

#[cfg(windows)]
fn kill_tree(child: &mut Child) {
    let mut command = Command::new("taskkill");
    command.args(["/T", "/F", "/PID", &child.id().to_string()]);
    no_window(&mut command);
    let _ = command.status();
    let _ = child.wait();
}

#[cfg(not(windows))]
fn kill_tree(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(test)]
mod tests {
    use super::{bundled_main, find_url, start_failure, ConnectError};
    use std::path::Path;

    #[test]
    fn finds_the_start_url() {
        let line = "Got6 is running at http://127.0.0.1:4517/?key=abc123";
        assert_eq!(find_url(line).as_deref(), Some("http://127.0.0.1:4517/?key=abc123"));
    }

    #[test]
    fn finds_the_open_link() {
        let line = "Sign-in link: http://127.0.0.1:4518/?key=def (works once, within a minute)";
        assert_eq!(find_url(line).as_deref(), Some("http://127.0.0.1:4518/?key=def"));
    }

    #[test]
    fn ignores_other_lines() {
        assert_eq!(find_url("Got6 is already running. Run got6 open to open it."), None);
        assert_eq!(find_url("see http://127.0.0.1:4517/ for more"), None);
    }

    fn lines(text: &[&str]) -> Vec<String> {
        text.iter().map(|line| line.to_string()).collect()
    }

    #[test]
    fn another_got6_running_is_its_own_case() {
        let seen = lines(&["Got6 is already running. Run got6 open to open it. (Port 4517; if it is not running, delete x and start again.)"]);
        assert_eq!(start_failure(&seen), ConnectError::AlreadyRunning);
    }

    #[test]
    fn other_failures_keep_the_last_lines() {
        let seen = lines(&["one", "two", "three", "four", "five", "six"]);
        assert_eq!(start_failure(&seen), ConnectError::Failed("Got6 did not start.\ntwo\nthree\nfour\nfive\nsix".to_string()));
        assert_eq!(start_failure(&[]), ConnectError::Failed("Got6 did not start.\n".to_string()));
    }

    #[test]
    fn the_bundled_build_sits_under_resources() {
        let main = bundled_main(Path::new("res"));
        assert_eq!(main, Path::new("res").join("got6").join("dist").join("server").join("main.js"));
    }
}
