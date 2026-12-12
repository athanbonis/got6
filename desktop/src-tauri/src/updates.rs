// Checks for a new version on start and from the tray, and installs it when the user says so.
// The channel is Got6's own Stable/Preview setting, read from settings.json in Got6's data folder.
use std::ffi::OsString;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

// Stable: GitHub's latest release (never a prerelease) and the latest.json the Desktop workflow attached to it.
pub const STABLE_ENDPOINT: &str = "https://github.com/athanbonis/got6/releases/latest/download/latest.json";
// Preview: the newest release or preview build in this list that has a latest.json.
pub const RELEASES_API: &str = "https://api.github.com/repos/athanbonis/got6/releases?per_page=20";
pub const RELEASES_PAGE: &str = "https://github.com/athanbonis/got6/releases";
const MANIFEST: &str = "latest.json";
// plugins.updater.pubkey in tauri.conf.json starts with this until the owner sets the real public key.
const PUBKEY_PLACEHOLDER: &str = "SET-AT-RELEASE";
const API_TIMEOUT: Duration = Duration::from_secs(30);
const USER_AGENT: &str = "Got6-desktop";

// Updates are on only with a real public key: without one the updater plugin is not loaded at all.
pub fn configured() -> bool {
    pubkey_set(include_str!("../tauri.conf.json"))
}

pub fn pubkey_set(conf: &str) -> bool {
    let conf: serde_json::Value = match serde_json::from_str(conf) {
        Ok(conf) => conf,
        Err(_) => return false,
    };
    let key = conf["plugins"]["updater"]["pubkey"].as_str().unwrap_or("").trim();
    !key.is_empty() && !key.starts_with(PUBKEY_PLACEHOLDER)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Channel {
    Stable,
    Preview,
}

// Got6 stores the Preview channel as "latest"; anything else, or no file, is Stable (Got6's default too).
pub fn channel_from_settings(text: Option<&str>) -> Channel {
    let value = text.and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok());
    match value.as_ref().and_then(|value| value["updateChannel"].as_str()) {
        Some("latest") => Channel::Preview,
        _ => Channel::Stable,
    }
}

// Got6's data folder, as src/server/core/dataDir.ts finds it: GOT6_HOME when set, else ~/.got6.
pub fn data_dir(got6_home: Option<OsString>, home: Option<PathBuf>) -> Option<PathBuf> {
    match got6_home {
        Some(dir) if !dir.to_string_lossy().trim().is_empty() => Some(PathBuf::from(dir.to_string_lossy().trim())),
        _ => home.map(|home| home.join(".got6")),
    }
}

// Read only; the server owns the file.
fn read_channel(app: &AppHandle) -> Channel {
    let dir = data_dir(std::env::var_os("GOT6_HOME"), app.path().home_dir().ok());
    let text = dir.and_then(|dir| std::fs::read_to_string(dir.join("settings.json")).ok());
    channel_from_settings(text.as_deref())
}

// A Got6 version: a release (v0.6.0) or a preview build of the next one (v0.7.0-preview.2), which comes before it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version {
    major: u64,
    minor: u64,
    patch: u64,
    // 0 for a preview build, 1 for the release, so a release sorts after its previews.
    release: u8,
    preview: u64,
}

fn number(text: &str) -> Option<u64> {
    if text.is_empty() || text.len() > 6 || !text.bytes().all(|b| b.is_ascii_digit()) || (text.len() > 1 && text.starts_with('0')) {
        return None;
    }
    text.parse().ok()
}

pub fn parse_version(text: &str) -> Option<Version> {
    let text = text.trim();
    let text = text.strip_prefix('v').unwrap_or(text);
    let (base, preview) = match text.split_once('-') {
        Some((base, pre)) => (base, Some(number(pre.strip_prefix("preview.")?).filter(|n| *n > 0)?)),
        None => (text, None),
    };
    let mut parts = base.split('.');
    let (major, minor, patch) = (number(parts.next()?)?, number(parts.next()?)?, number(parts.next()?)?);
    if parts.next().is_some() {
        return None;
    }
    Some(Version { major, minor, patch, release: u8::from(preview.is_none()), preview: preview.unwrap_or(0) })
}

// The Preview channel's latest.json: from GitHub's release list, the newest release or preview build (as on npm,
// Preview follows the newer of the two) that has one, if it is newer than the running version. Never older.
pub fn preview_manifest(releases: &str, current: &str) -> Option<String> {
    let current = parse_version(current)?;
    let releases: serde_json::Value = serde_json::from_str(releases).ok()?;
    let mut best: Option<(Version, String)> = None;
    for release in releases.as_array()? {
        if release["draft"].as_bool() != Some(false) {
            continue;
        }
        let Some(version) = release["tag_name"].as_str().and_then(parse_version) else { continue };
        // A preview build is a GitHub prerelease and a release is not; other prereleases are for testing.
        if release["prerelease"].as_bool() != Some(version.release == 0) {
            continue;
        }
        let url = release["assets"].as_array().and_then(|assets| {
            assets.iter().find(|asset| asset["name"].as_str() == Some(MANIFEST)).and_then(|asset| asset["browser_download_url"].as_str())
        });
        if let Some(url) = url {
            if best.as_ref().map_or(true, |(newest, _)| version > *newest) {
                best = Some((version, url.to_string()));
            }
        }
    }
    best.filter(|(version, _)| *version > current).map(|(_, url)| url)
}

// manual: from the tray, so every outcome gets an answer; on start only a found update speaks.
pub fn check(app: AppHandle, manual: bool) {
    if !configured() {
        if manual {
            tell(&app, &format!("This build does not update itself.\n\nGet a newer installer from {RELEASES_PAGE}"));
        }
        return;
    }
    tauri::async_runtime::spawn(async move {
        match find(&app).await {
            Ok(Some(update)) => offer(app, update),
            Ok(None) => {
                if manual {
                    tell(&app, "Got6 is up to date.");
                }
            }
            Err(error) => {
                crate::log_line(&app, &format!("Update check failed: {error}"));
                if manual {
                    tell(&app, &format!("Could not check for updates.\n{error}"));
                }
            }
        }
    });
}

async fn endpoint(app: &AppHandle) -> Result<Option<Url>, String> {
    let url = match read_channel(app) {
        Channel::Stable => Some(STABLE_ENDPOINT.to_string()),
        Channel::Preview => {
            let client = reqwest::Client::builder().user_agent(USER_AGENT).timeout(API_TIMEOUT).build().map_err(|e| e.to_string())?;
            let response = client.get(RELEASES_API).header("Accept", "application/vnd.github+json").send().await.map_err(|e| e.to_string())?;
            let text = response.error_for_status().map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
            preview_manifest(&text, &app.package_info().version.to_string())
        }
    };
    url.map(|url| Url::parse(&url).map_err(|e| e.to_string())).transpose()
}

async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let Some(endpoint) = endpoint(app).await? else { return Ok(None) };
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .and_then(|builder| builder.build())
        .map_err(|e| e.to_string())?;
    // The updater only offers a version newer than this one (semver), so switching channels never goes back.
    updater.check().await.map_err(|e| e.to_string())
}

fn offer(app: AppHandle, update: Update) {
    let notes = update.body.clone().filter(|notes| !notes.trim().is_empty()).unwrap_or_else(|| RELEASES_PAGE.to_string());
    let text = format!("Got6 {} is available (you have {}).\n\nWhat's new: {notes}\n\nInstall it and restart?", update.version, update.current_version);
    let handle = app.clone();
    app.dialog()
        .message(text)
        .title("Update Got6")
        .buttons(MessageDialogButtons::OkCancelCustom("Install and restart".to_string(), "Later".to_string()))
        .show(move |yes| {
            if yes {
                tauri::async_runtime::spawn(install(handle, update));
            }
        });
}

async fn install(app: AppHandle, update: Update) {
    crate::log_line(&app, &format!("Downloading Got6 {}", update.version));
    let bytes = match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => bytes,
        Err(error) => return failed(&app, &error.to_string(), false),
    };
    // The installer replaces the bundled Node and server, so ours must be stopped first.
    crate::stop_owned(&app);
    if let Err(error) = update.install(bytes) {
        return failed(&app, &error.to_string(), true);
    }
    crate::log_line(&app, "Update installed; restarting.");
    app.restart();
}

fn failed(app: &AppHandle, error: &str, restart_server: bool) {
    crate::log_line(app, &format!("Update failed: {error}"));
    tell(app, &format!("The update did not install.\n{error}"));
    if restart_server {
        crate::load_got6(app.clone());
    }
}

fn tell(app: &AppHandle, text: &str) {
    app.dialog().message(text).title("Got6").kind(MessageDialogKind::Info).show(|_| {});
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONF: &str = include_str!("../tauri.conf.json");

    // Until the owner sets the public key, the updater stays off and builds make no update bundles by default.
    #[test]
    fn updates_are_off_while_the_pubkey_is_the_placeholder() {
        assert!(!configured());
        let conf: serde_json::Value = serde_json::from_str(CONF).unwrap();
        assert_eq!(conf["bundle"]["createUpdaterArtifacts"], false);
        assert!(!pubkey_set(r#"{"plugins":{"updater":{"pubkey":"SET-AT-RELEASE: x"}}}"#));
        assert!(!pubkey_set(r#"{"plugins":{"updater":{"pubkey":"  "}}}"#));
        assert!(!pubkey_set(r#"{"plugins":{}}"#));
        assert!(!pubkey_set("not json"));
        assert!(pubkey_set(r#"{"plugins":{"updater":{"pubkey":"dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk="}}}"#));
    }

    // One version for the app and the npm package: the root package.json.
    #[test]
    fn the_version_comes_from_the_root_package_json() {
        let conf: serde_json::Value = serde_json::from_str(CONF).unwrap();
        assert_eq!(conf["version"], "../../package.json");
    }

    #[test]
    fn the_channel_is_got6s_setting() {
        assert_eq!(channel_from_settings(None), Channel::Stable);
        assert_eq!(channel_from_settings(Some("")), Channel::Stable);
        assert_eq!(channel_from_settings(Some("{")), Channel::Stable);
        assert_eq!(channel_from_settings(Some(r#"{"theme":"dark"}"#)), Channel::Stable);
        assert_eq!(channel_from_settings(Some(r#"{"updateChannel":"stable"}"#)), Channel::Stable);
        assert_eq!(channel_from_settings(Some(r#"{"updateChannel":"latest"}"#)), Channel::Preview);
        assert_eq!(channel_from_settings(Some(r#"{"updateChannel":"preview"}"#)), Channel::Stable);
    }

    #[test]
    fn the_data_folder_is_got6s() {
        let home = Some(PathBuf::from("home"));
        assert_eq!(data_dir(None, home.clone()), Some(PathBuf::from("home").join(".got6")));
        assert_eq!(data_dir(Some(OsString::from("  ")), home.clone()), Some(PathBuf::from("home").join(".got6")));
        assert_eq!(data_dir(Some(OsString::from("elsewhere")), home), Some(PathBuf::from("elsewhere")));
        assert_eq!(data_dir(None, None), None);
    }

    #[test]
    fn versions_sort_previews_before_their_release() {
        let v = |text| parse_version(text).unwrap();
        assert!(v("v0.6.0") < v("0.6.1"));
        assert!(v("0.7.0-preview.1") > v("0.6.9"));
        assert!(v("0.7.0-preview.1") < v("0.7.0-preview.2"));
        assert!(v("0.7.0-preview.10") > v("0.7.0-preview.9"));
        assert!(v("0.7.0-preview.9") < v("0.7.0"));
        assert!(v("0.10.0") > v("0.9.0"));
        for bad in ["", "v1.2", "1.2.3.4", "01.2.3", "1.2.3-beta.1", "1.2.3-preview.0", "1.2.3-preview.", "1.2.x"] {
            assert_eq!(parse_version(bad), None, "{bad}");
        }
    }

    fn release(tag: &str, prerelease: bool, draft: bool, manifest: bool) -> serde_json::Value {
        let assets = if manifest {
            serde_json::json!([{ "name": "Got6_x64-setup.exe", "browser_download_url": "x" }, { "name": "latest.json", "browser_download_url": format!("https://example.com/{tag}/latest.json") }])
        } else {
            serde_json::json!([])
        };
        serde_json::json!({ "tag_name": tag, "prerelease": prerelease, "draft": draft, "assets": assets })
    }

    fn list(releases: &[serde_json::Value]) -> String {
        serde_json::Value::Array(releases.to_vec()).to_string()
    }

    #[test]
    fn preview_follows_the_newer_of_release_and_preview() {
        let releases = list(&[release("v0.7.0-preview.2", true, false, true), release("v0.6.1", false, false, true), release("v0.6.0", false, false, true)]);
        assert_eq!(preview_manifest(&releases, "0.6.0").as_deref(), Some("https://example.com/v0.7.0-preview.2/latest.json"));
        // A release made after the last preview build still reaches the Preview channel.
        let releases = list(&[release("v0.7.0", false, false, true), release("v0.7.0-preview.2", true, false, true)]);
        assert_eq!(preview_manifest(&releases, "0.7.0-preview.2").as_deref(), Some("https://example.com/v0.7.0/latest.json"));
    }

    #[test]
    fn preview_skips_drafts_other_prereleases_and_releases_without_a_manifest() {
        let releases = list(&[
            release("v0.9.0", false, true, true),
            release("v0.8.0-rc.1", true, false, true),
            release("v0.8.0-preview.1", false, false, true),
            release("v0.7.0", true, false, true),
            release("v0.7.0-preview.3", true, false, false),
            release("v0.7.0-preview.2", true, false, true),
        ]);
        assert_eq!(preview_manifest(&releases, "0.6.0").as_deref(), Some("https://example.com/v0.7.0-preview.2/latest.json"));
    }

    #[test]
    fn preview_never_goes_back() {
        let releases = list(&[release("v0.6.0", false, false, true), release("v0.6.0-preview.1", true, false, true)]);
        assert_eq!(preview_manifest(&releases, "0.6.0"), None);
        assert_eq!(preview_manifest(&releases, "0.7.0-preview.1"), None);
        assert_eq!(preview_manifest(&releases, "0.5.9").as_deref(), Some("https://example.com/v0.6.0/latest.json"));
        assert_eq!(preview_manifest("[]", "0.6.0"), None);
        assert_eq!(preview_manifest("{}", "0.6.0"), None);
        assert_eq!(preview_manifest("not json", "0.6.0"), None);
    }
}
