// Claude Code, the agent Got6 runs by default: a one-time notice when it is not installed.
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

pub const MISSING_TITLE: &str = "Claude Code is not installed";
pub const MISSING_TEXT: &str = "Got6 runs coding agents with Claude Code, and the claude command was not found.\n\n\
Install it from https://code.claude.com/docs/en/setup, then quit and reopen Got6.\n\n\
Got6's Setup page shows the same check.";
// In the app's config folder once the notice was shown, so it shows once.
pub const SHOWN_MARKER: &str = "claude-notice-shown";

#[cfg(windows)]
const EXTENSIONS: &[&str] = &[".exe", ".cmd", ".bat", ".com"];
#[cfg(not(windows))]
const EXTENSIONS: &[&str] = &[""];

pub fn find_on_path(path: &OsStr) -> Option<PathBuf> {
    find_in(path, "claude", EXTENSIONS)
}

fn find_in(path: &OsStr, name: &str, extensions: &[&str]) -> Option<PathBuf> {
    std::env::split_paths(path)
        .filter(|dir| !dir.as_os_str().is_empty())
        .flat_map(|dir| extensions.iter().map(move |ext| dir.join(format!("{name}{ext}"))))
        .find(|file| is_file(file))
}

fn is_file(file: &Path) -> bool {
    file.metadata().map(|m| m.is_file()).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_a_program_in_any_path_folder() {
        let root = std::env::temp_dir().join(format!("got6-path-test-{}", std::process::id()));
        let (a, b) = (root.join("a"), root.join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(b.join("claude.cmd"), "").unwrap();
        let path = std::env::join_paths([&a, &b]).unwrap();
        assert_eq!(find_in(&path, "claude", &[".exe", ".cmd"]), Some(b.join("claude.cmd")));
        assert_eq!(find_in(&path, "claude", &[".exe"]), None);
        // A folder with the name is not the program.
        fs::create_dir_all(a.join("claude")).unwrap();
        assert_eq!(find_in(&path, "claude", &[""]), None);
        let _ = fs::remove_dir_all(&root);
    }
}
