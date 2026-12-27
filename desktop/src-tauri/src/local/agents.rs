//! The door for agents (Claude Code and others) of a Bento on this PC, only while they are let in
//! (Settings, Agents). It is an address that nobody but this PC can reach (127.0.0.1), and each agent
//! needs a key of its own, since every program of this PC can ask there. What an agent may do is the
//! server's to say (worker/agents.ts).
//!
//! Two things are there: `/mcp`, with a key, and `/upload/…`, where the one-time secret in the address
//! is the key (worker/upload.ts).

use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::http::{Head, Host, Http, Limits};
use super::{crypto, now_ms, Answer, Ask};
use crate::{config, Shell};

/// Not "Authorization": Claude Code sends this one along also where a sign-in is needed instead (a
/// Bento on a server), so one plugin does for both.
const KEY: &str = "X-Bento-Key";
const PORTS: std::ops::Range<u16> = 47831..47841;
/// (Two at once: the windows of Bento always have one part of the server for themselves.)
const LIMITS: Limits = Limits { bytes: 24 * 1024 * 1024, open: 16, at_once: 2, silent: Duration::from_secs(15), whole: Duration::from_secs(120) };
/// Keys that were made and never used go when there are more than so many.
const MOST_UNUSED: usize = 3;

/// An agent that was let in (config.json). Its key is not here, only what it adds up to.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub id: String,
    /// As it calls itself, once it has asked.
    pub name: String,
    pub key: String,
    pub added: u64,
    /// 0: never.
    pub seen: u64,
}

/// The door while it is open.
pub struct Door {
    http: Http,
    pub port: u16,
}

struct Agents {
    app: AppHandle,
}

impl Door {
    /// `was`: the port of before, which stands in the settings of the agents.
    pub fn open(app: &AppHandle, was: Option<u16>) -> Result<Self, String> {
        let host = Arc::new(Agents { app: app.clone() });
        let at = |p: u16| Http::open(p, LIMITS, host.clone()).ok();
        let found = match was {
            // (Just closed, or an older Bento is still going: a moment.)
            Some(p) => (0..10).find_map(|n| {
                std::thread::sleep(Duration::from_millis(if n == 0 { 0 } else { 300 }));
                at(p)
            }),
            None => PORTS.into_iter().find_map(at),
        };
        let http = found.ok_or("another program has the port")?;
        Ok(Door { port: http.port, http })
    }

    pub fn close(&self) {
        self.http.close();
    }
}

fn plain(status: u16, text: &str) -> Answer {
    Answer::text(status, "text/plain; charset=utf-8", text)
}

#[derive(PartialEq, Debug)]
enum Way {
    Mcp,
    Upload,
}

/// The two ways there are, letter by letter as they are given out: a ".." in one would lead to the rest
/// of the server.
fn way(method: &str, target: &str) -> Option<Way> {
    if target == "/mcp" {
        return Some(Way::Mcp);
    }
    let (secret, number) = target.strip_prefix("/upload/")?.split_once('/')?;
    let is = method == "PUT" && secret.len() == 43 && secret.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') && (1..=2).contains(&number.len()) && number.bytes().all(|b| b.is_ascii_digit());
    is.then_some(Way::Upload)
}

impl Host for Agents {
    fn refuse(&self, head: &Head) -> Option<Answer> {
        // (A page of the internet cannot lead a browser here under a name of its own.)
        let host = head.get("Host").unwrap_or("");
        if !host.strip_prefix("127.0.0.1:").or(host.strip_prefix("localhost:")).is_some_and(|p| p.parse::<u16>().is_ok()) {
            return Some(plain(403, "Not here."));
        }
        // Nor does a page of a browser ask here at all: agents are programs.
        if head.get("Origin").is_some() {
            return Some(plain(403, "Not from a page."));
        }
        match way(&head.method, &head.target) {
            None => Some(plain(404, "Not found")),
            Some(Way::Mcp) if !known(&self.app, head) => Some(plain(403, "Bento does not know this key. Take the command anew: Bento, Settings, Agents.")),
            _ => None,
        }
    }

    fn answer(&self, head: Head, body: Vec<u8>) -> Answer {
        let shell = self.app.state::<Shell>();
        // (Turned off, or its key removed, while this one was on its way.)
        let on = shell.config.lock().unwrap().agents;
        if !on || (head.target == "/mcp" && !known(&self.app, &head)) {
            return plain(503, "Bento lets no agents in now.");
        }
        let Some(local) = shell.local.lock().unwrap().clone() else { return plain(503, "Bento is starting.") };
        let host = head.get("Host").unwrap_or("").replace("localhost", "127.0.0.1");
        let headers = head.headers.into_iter().filter(|(k, _)| !k.eq_ignore_ascii_case(KEY)).collect();
        local.agent(Ask { method: head.method, url: format!("http://{host}{}", head.target), headers, body, device: true })
    }
}

/// Compared in the same time whatever is wrong.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

fn known(app: &AppHandle, ask: &Head) -> bool {
    let Some(key) = ask.get(KEY).filter(|k| k.len() == 64) else { return false };
    let sum = crypto::hex(&crypto::sha256(key.as_bytes()));
    let shell = app.state::<Shell>();
    let mut config = shell.config.lock().unwrap();
    let Some(a) = config.agent_keys.iter_mut().find(|a| same(a.key.as_bytes(), sum.as_bytes())) else { return false };
    // (Written down now and then, not with every question.)
    let now = now_ms();
    if now.saturating_sub(a.seen) > 60_000 {
        a.seen = now;
        if a.name.is_empty() {
            a.name = named(ask.get("User-Agent").unwrap_or(""));
        }
        config::save(app, &config);
    }
    true
}

/// "claude-code/2.1.0 (cli)": Claude Code.
fn named(agent: &str) -> String {
    let first: String = agent.split(['/', ' ']).next().unwrap_or("").chars().filter(|c| c.is_alphanumeric() || *c == '-').take(40).collect();
    match first.as_str() {
        "claude-code" => "Claude Code".into(),
        "" => "An agent".into(),
        _ => first,
    }
}

/// A key for one more agent. Only the person's screen has it: here stays what it adds up to.
pub fn new_key(app: &AppHandle) -> String {
    let secret = crypto::hex(&crypto::random(32));
    let shell = app.state::<Shell>();
    let mut config = shell.config.lock().unwrap();
    let unused = config.agent_keys.iter().filter(|a| a.seen == 0).count();
    if unused >= MOST_UNUSED {
        if let Some(at) = config.agent_keys.iter().position(|a| a.seen == 0) {
            config.agent_keys.remove(at);
        }
    }
    config.agent_keys.push(Agent { id: crypto::hex(&crypto::random(8)), name: String::new(), key: crypto::hex(&crypto::sha256(secret.as_bytes())), added: now_ms(), seen: 0 });
    config::save(app, &config);
    secret
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_two_ways() {
        use super::{way, Way};
        let secret = "aB3-_".repeat(9)[..43].to_string();
        assert_eq!(way("POST", "/mcp"), Some(Way::Mcp));
        assert_eq!(way("PUT", &format!("/upload/{secret}/12")), Some(Way::Upload));
        for (m, t) in [("POST", format!("/upload/{secret}/1")), ("PUT", format!("/upload/{secret}/")), ("PUT", format!("/upload/{secret}/123")), ("PUT", "/upload/../api/prefs".into()), ("PUT", format!("/upload/{secret}/1/../../../api/prefs")), ("PUT", format!("/upload/{}/1", "%2e%2e%2f".repeat(5)[..43].to_string())), ("GET", "/mcp/../api/boot".into()), ("GET", "/mcp?x".into()), ("GET", "/api/boot".into())] {
            assert_eq!(way(m, &t), None, "{m} {t}");
        }
    }

    #[test]
    fn it_says_who_asks() {
        assert_eq!(super::named("claude-code/2.1.0 (cli)"), "Claude Code");
        assert_eq!(super::named(""), "An agent");
        assert_eq!(super::named("other-agent 1"), "other-agent");
        assert!(super::same(b"ab", b"ab") && !super::same(b"ab", b"ac") && !super::same(b"ab", b"abc"));
    }
}
