//! A picture of a canvas for an agent (worker/canvasView.ts), on this PC: the page that draws it opens
//! in a window that is never shown, and the webview takes the picture of it. The page has all it needs
//! in itself, gets no command of this app, and may ask for nothing (its Content-Security-Policy).

use std::sync::{Mutex, OnceLock};

use tauri::AppHandle;

pub const SCHEME: &str = "bento-draw";
/// (With this first letter it is none of the windows that get the commands of the page: main.rs, let_page.)
pub const LABEL: &str = "-camera";

/// Set at the start of the app; without it (a test of the engine) there is no camera.
pub static APP: OnceLock<AppHandle> = OnceLock::new();
/// The page that is drawn now.
static PAGE: Mutex<Option<String>> = Mutex::new(None);
/// One picture at a time.
static TURN: Mutex<()> = Mutex::new(());

pub fn page() -> Vec<u8> {
    PAGE.lock().unwrap().clone().unwrap_or_default().into_bytes()
}

/// A file of the page of Bento that is in this app (dist/, scripts/desktop-web.mjs).
pub fn file(path: &str) -> Option<String> {
    let found = APP.get()?.asset_resolver().get(format!("app{path}"))?;
    (!found.mime_type.starts_with("text/html")).then(|| String::from_utf8_lossy(&found.bytes).into_owned())
}

#[cfg(not(windows))]
pub fn shoot(_html: String, _width: u32, _height: u32) -> Result<Vec<u8>, String> {
    Err("only on Windows".into())
}

/// Blocks until it is there: never on the thread of the windows.
#[cfg(windows)]
pub fn shoot(html: String, width: u32, height: u32) -> Result<Vec<u8>, String> {
    use base64::Engine as _;
    use tauri::{WebviewUrl, WebviewWindowBuilder};

    let app = APP.get().ok_or("no app")?;
    let _one = TURN.lock().unwrap_or_else(|e| e.into_inner());
    *PAGE.lock().unwrap() = Some(html);
    let shot = (|| {
        let at = url::Url::parse(&format!("{SCHEME}://localhost/")).map_err(|e| e.to_string())?;
        let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(at))
            .title("Bento")
            .inner_size(200.0, 200.0)
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .decorations(false)
            // (One browser for all windows: they start with the same words.)
            .additional_browser_args(&tauri::Manager::state::<crate::Shell>(app).browser_args)
            .build()
            .map_err(|e| e.to_string())?;
        let out = (|| {
            ask(&window, "Emulation.setDeviceMetricsOverride", serde_json::json!({ "width": width, "height": height, "deviceScaleFactor": 1, "mobile": false }))?;
            let ready = "new Promise((yes, no) => { const end = Date.now() + 15000; const t = setInterval(() => { if (document.body && document.body.dataset.ready) { clearInterval(t); yes(true); } else if (Date.now() > end) { clearInterval(t); no(new Error('not ready')); } }, 50); })";
            // (The first question can still be about the empty page before.)
            let mut said = serde_json::Value::Null;
            for _ in 0..40 {
                said = ask(&window, "Runtime.evaluate", serde_json::json!({ "expression": "location.protocol", "returnByValue": true }))?;
                if said["result"]["value"].as_str().is_some_and(|p| p != "about:") {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            let _ = said;
            let said = ask(&window, "Runtime.evaluate", serde_json::json!({ "expression": ready, "awaitPromise": true, "returnByValue": true }))?;
            if said["result"]["value"] != true {
                return Err("the page did not get ready".to_string());
            }
            let said = ask(&window, "Page.captureScreenshot", serde_json::json!({ "format": "png" }))?;
            let data = said["data"].as_str().ok_or("no picture")?;
            base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())
        })();
        let _ = window.destroy();
        // (Its name is free again only when it is gone.)
        for _ in 0..40 {
            if tauri::Manager::get_webview_window(app, LABEL).is_none() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        out
    })();
    *PAGE.lock().unwrap() = None;
    shot
}

/// A question in the debugging protocol of the webview, and its answer.
#[cfg(windows)]
fn ask(window: &tauri::WebviewWindow, method: &'static str, params: serde_json::Value) -> Result<serde_json::Value, String> {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::HSTRING;

    let (say, said) = std::sync::mpsc::channel::<Result<String, String>>();
    window
        .with_webview(move |view| {
            let no = say.clone();
            let run = || -> windows::core::Result<()> {
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, text| {
                    let _ = say.send(result.map(|_| text).map_err(|e| e.to_string()));
                    Ok(())
                }));
                unsafe { view.controller().CoreWebView2()?.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params.to_string()), &handler) }
            };
            if let Err(e) = run() {
                let _ = no.send(Err(e.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    let text = said.recv_timeout(std::time::Duration::from_secs(20)).map_err(|_| format!("{method}: no answer"))??;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}
