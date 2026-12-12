// Checks for a new version on start and from the tray, and installs it when the user says so.
use tauri::{AppHandle, Url};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

// Set at release: the latest.json the release workflow publishes. Until then updates are off.
pub const UPDATE_ENDPOINT: &str = "https://example.invalid/latest.json";

pub fn configured() -> bool {
    !UPDATE_ENDPOINT.contains("example.invalid")
}

// manual: from the tray, so every outcome gets an answer; on start only a found update speaks.
pub fn check(app: AppHandle, manual: bool) {
    if !configured() {
        if manual {
            tell(&app, "This build does not update itself yet.\n\nGet a newer installer from https://github.com/athanbonis/got6/releases");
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

async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let endpoint = Url::parse(UPDATE_ENDPOINT).map_err(|e| e.to_string())?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .and_then(|builder| builder.build())
        .map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

fn offer(app: AppHandle, update: Update) {
    let text = format!("Got6 {} is available (you have {}).\n\nInstall it and restart?", update.version, update.current_version);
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
    // The beta ships with updates off: no endpoint, so no updater plugin and no signed update bundles.
    #[test]
    fn updates_are_off_until_a_release_sets_them_up() {
        assert!(!super::configured());
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["bundle"]["createUpdaterArtifacts"], false);
    }

    // One version for the app and the npm package: the root package.json.
    #[test]
    fn the_version_comes_from_the_root_package_json() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["version"], "../../package.json");
    }
}
