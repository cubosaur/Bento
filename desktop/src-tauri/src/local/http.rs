//! The small server behind the two doors of a Bento on this PC: for the person's other devices
//! (devices.rs) and for agents (agents.rs). Every program of this PC can knock there, so nothing of what
//! it sends is taken for granted: one question for each connection, read within a time and up to a size,
//! and its body only once the question itself was let through.

use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use super::Answer;

const MOST_HEAD: usize = 32 * 1024;
/// The question itself (without its body) is here within this time.
const ASKING: Duration = Duration::from_secs(15);

/// What a door takes.
#[derive(Clone, Copy)]
pub struct Limits {
    /// The largest body.
    pub bytes: usize,
    /// The most connections at once: more wait at the door.
    pub open: usize,
    /// So many are answered at the same time: the windows of Bento ask the same server.
    pub at_once: usize,
    /// The other side is gone when nothing moves for so long.
    pub silent: Duration,
    /// A body is here within this time.
    pub whole: Duration,
}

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
    pub fn open(port: u16, limits: Limits, host: Arc<dyn Host>) -> std::io::Result<Self> {
        let door = TcpListener::bind(("127.0.0.1", port))?;
        let port = door.local_addr()?.port();
        let shut = Arc::new(AtomicBool::new(false));
        let (closed, open, turn) = (shut.clone(), Arc::new(AtomicUsize::new(0)), Arc::new(Turn { most: limits.at_once, busy: Mutex::new(0), free: Condvar::new() }));
        std::thread::spawn(move || {
            for stream in door.incoming() {
                if closed.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else {
                    std::thread::sleep(Duration::from_millis(50));
                    continue;
                };
                while open.load(Ordering::SeqCst) >= limits.open && !closed.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(10));
                }
                open.fetch_add(1, Ordering::SeqCst);
                let (host, open, turn) = (host.clone(), open.clone(), turn.clone());
                std::thread::spawn(move || {
                    let _ = one(stream, &limits, &*host, &turn);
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

struct Turn {
    most: usize,
    busy: Mutex<usize>,
    free: Condvar,
}

impl Turn {
    fn take<T>(&self, f: impl FnOnce() -> T) -> T {
        let mut n = self.busy.lock().unwrap();
        while *n >= self.most {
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

fn one(mut stream: TcpStream, limits: &Limits, host: &dyn Host, turn: &Turn) -> std::io::Result<()> {
    let until = Instant::now() + ASKING;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(ASKING))?;
    stream.set_write_timeout(Some(limits.silent))?;
    let mut got = Vec::new();
    let end = loop {
        if let Some(at) = got.windows(4).position(|w| w == b"\r\n\r\n") {
            break at;
        }
        if got.len() > MOST_HEAD {
            return say(&mut stream, plain(431, "Too much."), false);
        }
        if !more(&mut stream, &mut got, until)? {
            return Ok(());
        }
    };
    let Some(head) = read_head(&got[..end]) else { return say(&mut stream, plain(400, "That is no question."), false) };
    // (Its answer has everything but the body.)
    let bare = head.method == "HEAD";
    if let Some(no) = host.refuse(&head) {
        return say(&mut stream, no, bare);
    }
    let until = Instant::now() + limits.whole;
    stream.set_read_timeout(Some(limits.silent))?;
    let rest = got.split_off(end + 4);
    let body = match read_body(&mut stream, &head, rest, limits.bytes, until)? {
        Body::Here(b) => b,
        Body::Gone => return Ok(()),
        Body::Wrong(status, why) => return say(&mut stream, plain(status, why), bare),
    };
    let a = turn.take(|| host.answer(head, body));
    say(&mut stream, a, bare)
}

enum Body {
    Here(Vec<u8>),
    /// The other side is, or it took too long.
    Gone,
    Wrong(u16, &'static str),
}

/// `rest`: what came with the question.
fn read_body(stream: &mut TcpStream, head: &Head, mut rest: Vec<u8>, most: usize, until: Instant) -> std::io::Result<Body> {
    let long = head.get("Content-Length").map(|v| if v.bytes().all(|b| b.is_ascii_digit()) { v.parse::<u64>().map_err(|_| 413) } else { Err(400) });
    let parts = match (head.get("Transfer-Encoding"), &long) {
        (Some(t), None) if t.eq_ignore_ascii_case("chunked") => true,
        // (Both could be read in two ways.)
        (Some(_), _) => return Ok(Body::Wrong(400, "That is no length.")),
        (None, Some(Err(400))) => return Ok(Body::Wrong(400, "That is no length.")),
        (None, Some(Err(_))) => return Ok(Body::Wrong(413, "Too large.")),
        (None, Some(Ok(n))) if *n > most as u64 => return Ok(Body::Wrong(413, "Too large.")),
        _ => false,
    };
    let long = long.and_then(Result::ok).unwrap_or(0) as usize;
    if (parts || rest.len() < long) && head.get("Expect").is_some_and(|e| e.eq_ignore_ascii_case("100-continue")) {
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    }
    if !parts {
        while rest.len() < long {
            if !more(stream, &mut rest, until)? {
                return Ok(Body::Gone);
            }
        }
        rest.truncate(long);
        return Ok(Body::Here(rest));
    }
    // In parts: the length of each in a line before it, and one of 0 at the end.
    let (mut out, mut at) = (Vec::new(), 0);
    loop {
        let line = loop {
            if let Some(n) = rest[at..].windows(2).position(|w| w == b"\r\n") {
                break at + n;
            }
            if rest.len() - at > 1024 {
                return Ok(Body::Wrong(400, "That is no length."));
            }
            if !more(stream, &mut rest, until)? {
                return Ok(Body::Gone);
            }
        };
        let said = std::str::from_utf8(&rest[at..line]).unwrap_or("").split(';').next().unwrap_or("").trim();
        let n = match usize::from_str_radix(said, 16) {
            Ok(n) if !said.starts_with('+') => n,
            _ => return Ok(Body::Wrong(400, "That is no length.")),
        };
        if n == 0 {
            return Ok(Body::Here(out));
        }
        if n > most - out.len() {
            return Ok(Body::Wrong(413, "Too large."));
        }
        let from = line + 2;
        while rest.len() < from + n + 2 {
            if !more(stream, &mut rest, until)? {
                return Ok(Body::Gone);
            }
        }
        out.extend_from_slice(&rest[from..from + n]);
        rest.drain(..from + n + 2);
        at = 0;
    }
}

/// Reads on; false: the other side is gone, or it takes too long.
fn more(stream: &mut TcpStream, into: &mut Vec<u8>, until: Instant) -> std::io::Result<bool> {
    let mut part = [0u8; 16 * 1024];
    let n = stream.read(&mut part)?;
    into.extend_from_slice(&part[..n]);
    Ok(n > 0 && Instant::now() < until)
}

fn read_head(bytes: &[u8]) -> Option<Head> {
    // (A name in a header can be written in an old way.)
    let text = String::from_utf8_lossy(bytes);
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
    if twice("Content-Length") || twice("Transfer-Encoding") || twice("Host") {
        return None;
    }
    Some(Head { method: method.into(), target: target.into(), headers })
}

/// Every answer ends its connection: one that is kept would still stand when the door is closed, and
/// the other side would wait on it for ever.
fn say(stream: &mut TcpStream, a: Answer, bare: bool) -> std::io::Result<()> {
    let none = matches!(a.status, 204 | 304);
    let mut text = format!("HTTP/1.1 {} \r\nConnection: close\r\n", a.status);
    if !none {
        text += &format!("Content-Length: {}\r\n", a.body.len());
    }
    for (k, v) in a.headers.iter().filter(|(k, v)| !OWN.iter().any(|o| k.eq_ignore_ascii_case(o)) && !format!("{k}{v}").contains(['\r', '\n'])) {
        text += &format!("{k}: {v}\r\n");
    }
    stream.write_all((text + "\r\n").as_bytes())?;
    if !none && !bare {
        stream.write_all(&a.body)?;
    }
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

    const LIMITS: Limits = Limits { bytes: 1000, open: 16, at_once: 2, silent: Duration::from_secs(5), whole: Duration::from_secs(10) };

    struct Echo;
    impl Host for Echo {
        fn refuse(&self, head: &Head) -> Option<Answer> {
            (head.target != "/yes").then(|| plain(404, "no"))
        }
        fn answer(&self, head: Head, body: Vec<u8>) -> Answer {
            if head.get("x-slow").is_some() {
                std::thread::sleep(Duration::from_millis(1200));
            }
            if head.get("x-nap").is_some() {
                std::thread::sleep(Duration::from_millis(20));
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
        let door = Http::open(0, LIMITS, Arc::new(Echo)).unwrap();
        let p = door.port;
        assert!(ask(p, "PUT /yes HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\n\r\nhello").ends_with("PUT 5"));
        assert!(ask(p, "GET /yes HTTP/1.1\r\n\r\n").contains("Connection: close"));
        // A length nobody could send: no memory is taken for it, let in or not.
        assert!(ask(p, "PUT /yes HTTP/1.1\r\nContent-Length: 18446744073709551615\r\n\r\n").starts_with("HTTP/1.1 413"));
        assert!(ask(p, "PUT /no HTTP/1.1\r\nContent-Length: 9000000000000000000\r\n\r\n").starts_with("HTTP/1.1 404"));
        for bad in ["PUT /yes HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab", "PUT /yes HTTP/1.1\r\nContent-Length: -1\r\n\r\n", "nonsense\r\n\r\n", "GET http://x/yes HTTP/1.1\r\n\r\n"] {
            assert!(ask(p, bad).starts_with("HTTP/1.1 400"), "{bad}");
        }
        // In parts, as a proxy sends what it does not know the length of.
        let parts = |b: &str| ask(p, &format!("PUT /yes HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n{b}"));
        assert!(parts("5\r\nhello\r\n6;x=1\r\n world\r\n0\r\n\r\n").ends_with("PUT 11"));
        assert!(parts("0\r\n\r\n").ends_with("PUT 0"));
        assert!(parts("3e9\r\n").starts_with("HTTP/1.1 413"));
        assert!(parts("ffffffffffffffff\r\n").starts_with("HTTP/1.1 413"));
        assert!(parts("-1\r\n").starts_with("HTTP/1.1 400"));
        assert!(ask(p, "PUT /yes HTTP/1.1\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n").starts_with("HTTP/1.1 400"));
        assert!(ask(p, "HEAD /yes HTTP/1.1\r\n\r\n").ends_with("\r\n\r\n"));
        // Some that say a length and send nothing keep nobody else out.
        let idle: Vec<_> = (0..6).map(|_| { let mut s = TcpStream::connect(("127.0.0.1", p)).unwrap(); s.write_all(b"PUT /yes HTTP/1.1\r\nContent-Length: 500\r\n\r\n").unwrap(); s }).collect();
        assert!(ask(p, "GET /yes HTTP/1.1\r\n\r\n").ends_with("GET 0"));
        drop(idle);
        // More at once than there may be: they wait, and all are answered.
        let many: Vec<_> = (0..60).map(|_| std::thread::spawn(move || ask(p, "GET /yes HTTP/1.1\r\nX-Nap: 1\r\n\r\n"))).collect();
        assert!(many.into_iter().all(|t| t.join().unwrap().ends_with("GET 0")));
    }

    #[test]
    fn closed_and_open_again_while_one_is_answered() {
        let door = Http::open(0, LIMITS, Arc::new(Echo)).unwrap();
        let p = door.port;
        let slow = std::thread::spawn(move || ask(p, "GET /yes HTTP/1.1\r\nX-Slow: 1\r\n\r\n"));
        std::thread::sleep(Duration::from_millis(200));
        door.close();
        std::thread::sleep(Duration::from_millis(200));
        assert!(TcpStream::connect_timeout(&([127, 0, 0, 1], p).into(), Duration::from_millis(500)).is_err());
        let again = Http::open(p, LIMITS, Arc::new(Echo)).unwrap();
        assert!(ask(p, "GET /yes HTTP/1.1\r\n\r\n").ends_with("GET 0"));
        assert!(slow.join().unwrap().ends_with("GET 0"));
        again.close();
    }
}
