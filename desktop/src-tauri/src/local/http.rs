//! The small server behind the door for agents (agents.rs). Every program of this PC can knock there,
//! so nothing of what it sends is taken for granted: one question for each connection, read within a
//! time and up to a size, and its body only once the question itself was let through.

use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use super::Answer;

/// The most connections at once: more are let go.
const MOST_OPEN: usize = 16;
/// So many are answered at the same time, so the windows of Bento never wait for all of them.
const AT_ONCE: usize = 2;
const MOST_HEAD: usize = 32 * 1024;
/// A connection that says nothing for so long is over, and a question is here within the second time.
const SILENT: Duration = Duration::from_secs(15);
const WHOLE: Duration = Duration::from_secs(120);
/// Headers that are written here, not taken from an answer.
const OWN: [&str; 3] = ["connection", "transfer-encoding", "content-length"];

/// A question without its body.
#[derive(Debug)]
pub struct Head {
    pub method: String,
    /// As it stands there, with what is behind the "?".
    pub target: String,
    pub headers: Vec<(String, String)>,
}

impl Head {
    pub fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

pub trait Host: Send + Sync + 'static {
    /// The answer to a question that goes no further.
    fn refuse(&self, head: &Head) -> Option<Answer>;
    fn answer(&self, head: Head, body: Vec<u8>) -> Answer;
}

pub struct Http {
    pub port: u16,
    shut: Arc<AtomicBool>,
}

impl Http {
    pub fn open(port: u16, most_bytes: usize, host: Arc<dyn Host>) -> std::io::Result<Self> {
        let door = TcpListener::bind(("127.0.0.1", port))?;
        let port = door.local_addr()?.port();
        let shut = Arc::new(AtomicBool::new(false));
        let (closed, open, turn) = (shut.clone(), Arc::new(AtomicUsize::new(0)), Arc::new(Turn::default()));
        std::thread::spawn(move || {
            for stream in door.incoming() {
                if closed.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else {
                    std::thread::sleep(Duration::from_millis(50));
                    continue;
                };
                if open.load(Ordering::SeqCst) >= MOST_OPEN {
                    continue;
                }
                open.fetch_add(1, Ordering::SeqCst);
                let (host, open, turn) = (host.clone(), open.clone(), turn.clone());
                std::thread::spawn(move || {
                    let _ = one(stream, most_bytes, &*host, &turn);
                    open.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
        Ok(Http { port, shut })
    }

    /// Nobody new comes in, and the port is free. Who is in gets the answer.
    pub fn close(&self) {
        self.shut.store(true, Ordering::SeqCst);
        // (It waits for the next one: here it is.)
        let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], self.port).into(), Duration::from_secs(1));
    }
}

#[derive(Default)]
struct Turn {
    busy: Mutex<usize>,
    free: Condvar,
}

impl Turn {
    fn take<T>(&self, f: impl FnOnce() -> T) -> T {
        let mut n = self.busy.lock().unwrap();
        while *n >= AT_ONCE {
            n = self.free.wait(n).unwrap();
        }
        *n += 1;
        drop(n);
        let out = f();
        *self.busy.lock().unwrap() -= 1;
        self.free.notify_one();
        out
    }
}

fn plain(status: u16, text: &str) -> Answer {
    Answer::text(status, "text/plain; charset=utf-8", text)
}

fn one(mut stream: TcpStream, most: usize, host: &dyn Host, turn: &Turn) -> std::io::Result<()> {
    let until = Instant::now() + WHOLE;
    stream.set_read_timeout(Some(SILENT))?;
    stream.set_write_timeout(Some(SILENT))?;
    let mut got = Vec::new();
    let end = loop {
        if let Some(at) = got.windows(4).position(|w| w == b"\r\n\r\n") {
            break at;
        }
        if got.len() > MOST_HEAD {
            return say(&mut stream, plain(431, "Too much."));
        }
        if !more(&mut stream, &mut got, until)? {
            return Ok(());
        }
    };
    let Some(head) = read_head(&got[..end]) else { return say(&mut stream, plain(400, "That is no question.")) };
    if let Some(no) = host.refuse(&head) {
        return say(&mut stream, no);
    }
    if head.get("Transfer-Encoding").is_some() {
        return say(&mut stream, plain(411, "Say how long it is (Content-Length)."));
    }
    let long = match head.get("Content-Length").map(|v| v.parse::<usize>()) {
        None => 0,
        Some(Ok(n)) if n <= most => n,
        Some(Ok(_)) => return say(&mut stream, plain(413, "Too large.")),
        Some(Err(_)) => return say(&mut stream, plain(400, "That is no length.")),
    };
    let mut body = got.split_off(end + 4);
    if body.len() < long && head.get("Expect").is_some_and(|e| e.eq_ignore_ascii_case("100-continue")) {
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    }
    while body.len() < long {
        if !more(&mut stream, &mut body, until)? {
            return Ok(());
        }
    }
    body.truncate(long);
    let a = turn.take(|| host.answer(head, body));
    say(&mut stream, a)
}

/// Reads on; false: the other side is gone, or it takes too long.
fn more(stream: &mut TcpStream, into: &mut Vec<u8>, until: Instant) -> std::io::Result<bool> {
    let mut part = [0u8; 16 * 1024];
    let n = stream.read(&mut part)?;
    into.extend_from_slice(&part[..n]);
    Ok(n > 0 && Instant::now() < until)
}

fn read_head(bytes: &[u8]) -> Option<Head> {
    let text = std::str::from_utf8(bytes).ok()?;
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, target, version) = (first.next()?, first.next()?, first.next()?);
    if first.next().is_some() || !version.starts_with("HTTP/1.") || method.is_empty() || !method.bytes().all(|b| b.is_ascii_uppercase()) || !target.starts_with('/') {
        return None;
    }
    let headers: Option<Vec<_>> = lines.map(|l| l.split_once(':').filter(|(k, _)| !k.is_empty() && !k.contains([' ', '\t'])).map(|(k, v)| (k.to_string(), v.trim().to_string()))).collect();
    let headers = headers?;
    // (Said twice it can be read in two ways.)
    let twice = |name: &str| headers.iter().filter(|(k, _)| k.eq_ignore_ascii_case(name)).count() > 1;
    if twice("Content-Length") || twice("Host") {
        return None;
    }
    Some(Head { method: method.into(), target: target.into(), headers })
}

/// Every answer ends its connection: one that is kept would still stand when the door is closed, and
/// an agent would wait on it for ever.
fn say(stream: &mut TcpStream, a: Answer) -> std::io::Result<()> {
    let mut text = format!("HTTP/1.1 {} \r\nConnection: close\r\nContent-Length: {}\r\n", a.status, a.body.len());
    for (k, v) in a.headers.iter().filter(|(k, v)| !OWN.iter().any(|o| k.eq_ignore_ascii_case(o)) && !format!("{k}{v}").contains(['\r', '\n'])) {
        text += &format!("{k}: {v}\r\n");
    }
    stream.write_all((text + "\r\n").as_bytes())?;
    stream.write_all(&a.body)?;
    stream.flush()?;
    // (What still comes is read and dropped for a moment: else the other side hears of a broken
    // connection in place of the answer.)
    stream.shutdown(Shutdown::Write)?;
    stream.set_read_timeout(Some(Duration::from_millis(500)))?;
    let until = Instant::now() + Duration::from_secs(5);
    let mut part = [0u8; 16 * 1024];
    while Instant::now() < until && stream.read(&mut part)? > 0 {}
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Echo;
    impl Host for Echo {
        fn refuse(&self, head: &Head) -> Option<Answer> {
            (head.target != "/yes").then(|| plain(404, "no"))
        }
        fn answer(&self, head: Head, body: Vec<u8>) -> Answer {
            if head.get("x-slow").is_some() {
                std::thread::sleep(Duration::from_millis(1200));
            }
            plain(200, &format!("{} {}", head.method, body.len()))
        }
    }

    fn ask(port: u16, text: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        s.write_all(text.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    #[test]
    fn a_question_and_what_is_none() {
        let door = Http::open(0, 1000, Arc::new(Echo)).unwrap();
        let p = door.port;
        assert!(ask(p, "PUT /yes HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\n\r\nhello").ends_with("PUT 5"));
        assert!(ask(p, "GET /yes HTTP/1.1\r\n\r\n").contains("Connection: close"));
        // A length nobody could send: no memory is taken for it, let in or not.
        assert!(ask(p, "PUT /yes HTTP/1.1\r\nContent-Length: 18446744073709551615\r\n\r\n").starts_with("HTTP/1.1 413"));
        assert!(ask(p, "PUT /no HTTP/1.1\r\nContent-Length: 9000000000000000000\r\n\r\n").starts_with("HTTP/1.1 404"));
        for bad in ["PUT /yes HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab", "PUT /yes HTTP/1.1\r\nContent-Length: -1\r\n\r\n", "nonsense\r\n\r\n", "GET http://x/yes HTTP/1.1\r\n\r\n"] {
            assert!(ask(p, bad).starts_with("HTTP/1.1 400"), "{bad}");
        }
        assert!(ask(p, "PUT /yes HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n").starts_with("HTTP/1.1 411"));
        // Some that say a length and send nothing keep nobody else out.
        let idle: Vec<_> = (0..6).map(|_| { let mut s = TcpStream::connect(("127.0.0.1", p)).unwrap(); s.write_all(b"PUT /yes HTTP/1.1\r\nContent-Length: 500\r\n\r\n").unwrap(); s }).collect();
        assert!(ask(p, "GET /yes HTTP/1.1\r\n\r\n").ends_with("GET 0"));
        drop(idle);
    }

    #[test]
    fn closed_and_open_again_while_one_is_answered() {
        let door = Http::open(0, 1000, Arc::new(Echo)).unwrap();
        let p = door.port;
        let slow = std::thread::spawn(move || ask(p, "GET /yes HTTP/1.1\r\nX-Slow: 1\r\n\r\n"));
        std::thread::sleep(Duration::from_millis(200));
        door.close();
        std::thread::sleep(Duration::from_millis(200));
        assert!(TcpStream::connect_timeout(&([127, 0, 0, 1], p).into(), Duration::from_millis(500)).is_err());
        let again = Http::open(p, 1000, Arc::new(Echo)).unwrap();
        assert!(ask(p, "GET /yes HTTP/1.1\r\n\r\n").ends_with("GET 0"));
        assert!(slow.join().unwrap().ends_with("GET 0"));
        again.close();
    }
}
