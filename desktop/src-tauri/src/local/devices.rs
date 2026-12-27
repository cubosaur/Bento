//! "Use Bento on my other devices": the door for the person's phone and other PCs, only while that is
//! turned on. This PC answers on an address that only it can reach (127.0.0.1), and Tailscale
//! (tailscale.rs) leads the person's own devices there, over https.
//!
//! Tailscale alone lets nobody in: a network of it can have other people in it. Each device needs a
//! key of its own. It gets one once: it shows four numbers, this PC shows the same ones, and the
//! person says yes here. Without a key there is only the page that asks for one (join.html).

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::http::{Head, Host, Http, Limits};
use super::{crypto, now_ms, Answer, Ask};
use crate::{config, tabs, Shell};

const COOKIE: &str = "bento-device";
const JOIN_PAGE: &str = include_str!("join.html");
/// A request to join waits this long for the person.
const WAIT: Duration = Duration::from_secs(180);
const MOST_WAITING: usize = 3;
/// The largest thing a device can send is a picture (worker/index.ts: MAX_IMAGE), or many weeks, over a
/// slow connection. A page asks for all its files together. A few are answered at once: one may wait for
/// Garmin.
const LIMITS: Limits = Limits { bytes: 24 * 1024 * 1024, open: 128, at_once: 6, silent: Duration::from_secs(60), whole: Duration::from_secs(15 * 60) };

/// A device that was let in (config.json). Its key is not here, only what it adds up to.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    /// "phone" or "desktop": its icon.
    pub kind: String,
    pub key: String,
    pub added: u64,
    pub seen: u64,
}

struct Asking {
    id: String,
    key: String,
    code: String,
    name: String,
    kind: String,
    since: Instant,
    /// What the person said.
    said: Option<bool>,
}

/// The door while it is open.
pub struct Door {
    http: Http,
    pub port: u16,
    at: Arc<Devices>,
}

struct Devices {
    app: AppHandle,
    /// The name this PC has in the network of Tailscale; only questions for it are answered (a page
    /// of the internet cannot lead a browser here under a name of its own).
    host: Mutex<String>,
    asking: Mutex<Vec<Asking>>,
}

impl Door {
    pub fn open(app: &AppHandle, host: &str) -> Result<Self, String> {
        let at = Arc::new(Devices { app: app.clone(), host: Mutex::new(host.into()), asking: Mutex::default() });
        let http = (47811..47821).find_map(|p| Http::open(p, LIMITS, at.clone()).ok()).ok_or("no port is free")?;
        Ok(Door { port: http.port, http, at })
    }

    pub fn called(&self, host: &str) {
        *self.at.host.lock().unwrap() = host.into();
    }

    pub fn close(&self) {
        self.http.close();
    }

    /// The person's answer to the four numbers.
    pub fn say(&self, id: &str, yes: bool) -> bool {
        let mut list = self.at.asking.lock().unwrap();
        match list.iter_mut().find(|a| a.id == id && a.said.is_none() && a.since.elapsed() < WAIT) {
            Some(a) => {
                a.said = Some(yes);
                true
            }
            None => false,
        }
    }
}

impl Host for Devices {
    /// Everything but what a device that was let in asks of the server.
    fn refuse(&self, ask: &Head) -> Option<Answer> {
        let host = self.host.lock().unwrap().clone();
        if host.is_empty() || ask.get("Host") != Some(&host) {
            return Some(Answer::text(403, "text/plain; charset=utf-8", "Not here."));
        }
        // (What changes something comes from the page of this Bento only.)
        let ours = |o: &str| o == format!("https://{host}") || (cfg!(debug_assertions) && o == format!("http://{host}"));
        if !matches!(ask.method.as_str(), "GET" | "HEAD") && ask.get("Origin").is_some_and(|o| !ours(o)) {
            return Some(Answer::text(403, "text/plain; charset=utf-8", "Not from there."));
        }
        let path = path_of(ask);
        if path == "/join" || path.starts_with("/join/") {
            return Some(join(&self.app, &self.asking, ask, path));
        }
        if who(&self.app, ask).is_some() {
            return None;
        }
        // (Nothing is taken from a device that is not known.)
        if matches!(path, "/version.json" | "/favicon.svg" | "/manifest.webmanifest") {
            return Some(self.serve(&ask.method, &ask.target, vec![], vec![]));
        }
        if path.starts_with("/api/") {
            return Some(out());
        }
        let mut page = Answer::text(401, "text/html; charset=utf-8", JOIN_PAGE);
        page.headers.push(("X-Frame-Options".into(), "DENY".into()));
        Some(page)
    }

    fn answer(&self, ask: Head, body: Vec<u8>) -> Answer {
        // (Asked once more: it can be removed, or all of this turned off, while its body was on its way.)
        let on = self.app.state::<Shell>().config.lock().unwrap().share;
        let Some(cookie) = who(&self.app, &ask).filter(|_| on) else { return out() };
        // (The cookie of a browser lasts 400 days at most: each start gives it anew.)
        let again = (path_of(&ask) == "/").then_some(cookie);
        let headers = ask.headers.into_iter().filter(|(k, _)| !k.eq_ignore_ascii_case("Cookie")).collect();
        let mut a = self.serve(&ask.method, &ask.target, headers, body);
        if let Some(cookie) = again {
            a.headers.push(("Set-Cookie".into(), cookie));
        }
        a
    }
}

impl Devices {
    fn serve(&self, method: &str, target: &str, headers: Vec<(String, String)>, body: Vec<u8>) -> Answer {
        let Some(local) = self.app.state::<Shell>().local.lock().unwrap().clone() else { return Answer::text(503, "text/plain", "Bento is starting") };
        let url = format!("https://{}{target}", self.host.lock().unwrap());
        let mut a = local.ask(&self.app, Ask { method: method.into(), url, headers, body, device: true });
        a.headers.push(("X-Frame-Options".into(), "DENY".into()));
        a
    }
}

/// As a sign-in that ended: the page of Bento knows an answer that leads elsewhere.
fn out() -> Answer {
    Answer { status: 302, headers: vec![("Location".into(), "/".into()), ("Cache-Control".into(), "no-store".into())], body: vec![] }
}

fn path_of(ask: &Head) -> &str {
    ask.target.split('?').next().unwrap_or("/")
}

fn cookie(value: &str) -> String {
    let secure = if cfg!(debug_assertions) && std::env::var_os("HQ_DEV_TAILSCALE").is_some() { "" } else { " Secure;" };
    format!("{COOKIE}={value}; Path=/; HttpOnly;{secure} SameSite=Lax; Max-Age=34560000")
}

/// Was this device let in? Its cookie, to give again.
fn who(app: &AppHandle, ask: &Head) -> Option<String> {
    let value = ask.get("Cookie")?.split(';').find_map(|c| c.trim().strip_prefix(COOKIE)?.strip_prefix('=').map(str::to_string))?;
    let (id, key) = value.split_once('.')?;
    let sum = crypto::hex(&crypto::sha256(key.as_bytes()));
    let shell = app.state::<Shell>();
    let mut config = shell.config.lock().unwrap();
    let d = config.devices.iter_mut().find(|d| d.id == id && same(d.key.as_bytes(), sum.as_bytes()))?;
    // (Written down now and then, not with every question.)
    let now = now_ms();
    if now.saturating_sub(d.seen) > 60_000 {
        d.seen = now;
        config::save(app, &config);
    }
    Some(cookie(&value))
}

/// Compared in the same time whatever is wrong.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// A device that is not known: `POST /join` begins, `GET /join/<id>` asks what the person said.
fn join(app: &AppHandle, asking: &Mutex<Vec<Asking>>, ask: &Head, path: &str) -> Answer {
    let no = |status, why: &str| Answer::json(status, serde_json::json!({ "error": why }));
    let mut list = asking.lock().unwrap();
    list.retain(|a| a.since.elapsed() < WAIT + Duration::from_secs(30));
    if path == "/join" && ask.method == "POST" {
        if list.iter().filter(|a| a.said.is_none()).count() >= MOST_WAITING {
            return no(429, "too many devices ask");
        }
        let n = crypto::random(4).iter().fold(0u32, |n, b| (n << 8) | *b as u32) % 10_000;
        let a = Asking { id: crypto::uuid(), key: crypto::hex(&crypto::random(32)), code: format!("{n:04}"), name: String::new(), kind: String::new(), since: Instant::now(), said: None };
        let (id, code) = (a.id.clone(), a.code.clone());
        let out = Answer::json(200, serde_json::json!({ "id": id, "key": a.key, "code": code }));
        list.push(a);
        drop(list);
        // (Its place is taken before Tailscale is asked for its name: that takes a moment, and a program.)
        let (name, kind) = named(ask);
        let detail = serde_json::json!({ "id": id, "code": code, "name": name, "kind": kind }).to_string();
        if let Some(a) = asking.lock().unwrap().iter_mut().find(|a| a.id == id) {
            (a.name, a.kind) = (name, kind);
        }
        tell(app, "hq-join", &detail);
        return out;
    }
    let id = path.trim_start_matches("/join/");
    let key = ask.get("X-Join").unwrap_or("").to_string();
    let Some(at) = list.iter().position(|a| a.id == id && same(a.key.as_bytes(), key.as_bytes())) else { return no(404, "gone") };
    if ask.method == "DELETE" {
        let a = list.remove(at);
        drop(list);
        tell(app, "hq-join-over", &serde_json::json!({ "id": a.id }).to_string());
        return Answer::json(200, serde_json::json!({}));
    }
    if list[at].said.is_none() && list[at].since.elapsed() > WAIT {
        return no(404, "gone");
    }
    match list[at].said {
        None => Answer::json(200, serde_json::json!({ "state": "wait" })),
        Some(false) => {
            list.remove(at);
            Answer::json(200, serde_json::json!({ "state": "no" }))
        }
        Some(true) => {
            let a = list.remove(at);
            drop(list);
            let shell = app.state::<Shell>();
            let mut config = shell.config.lock().unwrap();
            // (An id for the list, a key that only the device has.)
            let secret = crypto::hex(&crypto::random(32));
            let id = crypto::hex(&crypto::random(8));
            config.devices.push(Device { id: id.clone(), name: a.name, kind: a.kind, key: crypto::hex(&crypto::sha256(secret.as_bytes())), added: now_ms(), seen: now_ms() });
            config::save(app, &config);
            drop(config);
            tell(app, "hq-joined", "null");
            let mut out = Answer::json(200, serde_json::json!({ "state": "in" }));
            out.headers.push(("Set-Cookie".into(), cookie(&format!("{id}.{secret}"))));
            out
        }
    }
}

/// What to call it: its name in Tailscale, else what its browser says it is.
fn named(ask: &Head) -> (String, String) {
    let agent = ask.get("User-Agent").unwrap_or("");
    let has = |w: &str| agent.contains(w);
    let (name, kind) = if has("iPad") || has("Tablet") { ("Tablet", "phone") } else if has("iPhone") || has("Android") { ("Phone", "phone") } else { ("PC", "desktop") };
    let from = ask.get("X-Forwarded-For").and_then(|f| f.split(',').next()).map(str::trim).filter(|f| f.parse::<std::net::IpAddr>().is_ok());
    let own = from.and_then(super::tailscale::name_of);
    (own.unwrap_or_else(|| name.into()), kind.into())
}

/// Tell the page of the window in front; it comes up when the person has to answer.
fn tell(app: &AppHandle, what: &str, detail: &str) {
    if what == "hq-join" {
        crate::tray::show(app);
    }
    if let Some(w) = tabs::any(app) {
        let _ = w.eval(format!("window.dispatchEvent(new CustomEvent('{what}', {{ detail: {detail} }}))"));
        if what == "hq-join" {
            crate::window::flash(&w);
        }
    }
}
