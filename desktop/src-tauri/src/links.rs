// What the window may load. Only the app's own page and the Got6 server it uses stay inside;
// web links go to the default browser.
use tauri::Url;

// The Restart button on the app's own page (ui/index.html) navigates here; the app acts on it and never loads it.
#[cfg(test)]
const RESTART_URL: &str = "http://got6.invalid/restart";

#[derive(Debug, PartialEq, Eq)]
pub enum Nav {
    Allow,
    External,
    Restart,
    Block,
}

// port: the Got6 server's port, 0 while none is known.
pub fn classify(url: &Url, port: u16) -> Nav {
    if is_local_page(url) || url.scheme() == "about" {
        return Nav::Allow;
    }
    let host = url.host_str().unwrap_or("");
    match url.scheme() {
        "http" if host == "got6.invalid" => {
            if url.path() == "/restart" {
                Nav::Restart
            } else {
                Nav::Block
            }
        }
        "http" if host == "127.0.0.1" && port != 0 && url.port() == Some(port) => Nav::Allow,
        "http" | "https" | "mailto" => Nav::External,
        _ => Nav::Block,
    }
}

// The bundled page: tauri://localhost on macOS and Linux, http(s)://tauri.localhost on Windows.
pub fn is_local_page(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        _ => false,
    }
}

// The port in a URL the server printed, if it is one of Got6's.
pub fn server_port(url: &Url) -> u16 {
    if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") {
        url.port().unwrap_or(0)
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nav(url: &str, port: u16) -> Nav {
        classify(&Url::parse(url).unwrap(), port)
    }

    #[test]
    fn keeps_the_app_and_its_server_inside() {
        assert_eq!(nav("tauri://localhost/index.html", 0), Nav::Allow);
        assert_eq!(nav("http://tauri.localhost/index.html", 0), Nav::Allow);
        assert_eq!(nav("http://127.0.0.1:4517/?key=abc", 4517), Nav::Allow);
        assert_eq!(nav("about:blank", 4517), Nav::Allow);
    }

    #[test]
    fn sends_web_links_to_the_browser() {
        assert_eq!(nav("https://example.com/pr/1", 4517), Nav::External);
        assert_eq!(nav("mailto:someone@example.com", 4517), Nav::External);
        // Another local port is not Got6's.
        assert_eq!(nav("http://127.0.0.1:9999/", 4517), Nav::External);
        assert_eq!(nav("http://127.0.0.1:4517/", 0), Nav::External);
        assert_eq!(nav("http://localhost:4517/", 4517), Nav::External);
    }

    #[test]
    fn blocks_other_schemes_and_knows_restart() {
        assert_eq!(nav("file:///etc/passwd", 4517), Nav::Block);
        assert_eq!(nav("ms-settings:privacy", 4517), Nav::Block);
        assert_eq!(nav(RESTART_URL, 4517), Nav::Restart);
        assert_eq!(nav("http://got6.invalid/other", 4517), Nav::Block);
    }

    // The bundled page runs only its own files: a strict CSP, and no inline script for it to need.
    #[test]
    fn the_app_page_has_a_strict_csp() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = conf["app"]["security"]["csp"].as_str().expect("a CSP is set");
        assert!(csp.contains("default-src 'none'"));
        assert!(csp.contains("script-src 'self';"));
        assert!(!csp.contains("unsafe"));
        let page = include_str!("../../ui/index.html");
        assert!(!page.contains("<script>"));
        assert!(!page.contains("<style>"));
    }

    #[test]
    fn reads_the_server_port() {
        assert_eq!(server_port(&Url::parse("http://127.0.0.1:4518/?key=x").unwrap()), 4518);
        assert_eq!(server_port(&Url::parse("https://example.com:4518/").unwrap()), 0);
    }
}
