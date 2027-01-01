use crate::job_object::ProcessGuardian;
use crate::pi_resolver::ResolvedPi;
use crate::trust_service::normalize_windows_path;
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::io;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock as StdRwLock};
use std::time::Duration;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot, Mutex};
use uuid::Uuid;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const STDERR_RING_CAPACITY: usize = 30;
const PREWARM_UNCLAIMED_TTL_SECS: u64 = 30;

pub trait RpcSink: Send + Sync + 'static {
    fn emit_rpc_event(&self, thread_id: &str, event: Value);
    fn emit_ext_ui(&self, thread_id: &str, request: Value);
    fn emit_worker_exit(&self, thread_id: &str, exit_code: Option<i32>, stderr_tail: Vec<String>);
}

#[derive(Debug, Clone)]
pub struct RpcStartOptions {
    pub thread_id: String,
    pub cwd: PathBuf,
    pub session_file: Option<PathBuf>,
    pub fork_from: Option<PathBuf>,
    pub no_session: bool,
    pub trust_args: Vec<String>,
    pub initial_name: Option<String>,
}

pub struct RpcFrameReader;

impl RpcFrameReader {
    /// Strict LF (0x0A) JSONL framing per Pi v1.12.0 docs/rpc.md.
    /// Strips an optional trailing CR (0x0D) before LF, never splitting on U+2028/U+2029.
    pub async fn read_next_frame<R: AsyncBufRead + Unpin>(
        reader: &mut R,
        buf: &mut Vec<u8>,
    ) -> io::Result<Option<String>> {
        loop {
            buf.clear();
            let n = reader.read_until(b'\n', buf).await?;
            if n == 0 {
                return Ok(None);
            }
            if buf.last() == Some(&b'\n') {
                buf.pop();
            }
            if buf.last() == Some(&b'\r') {
                buf.pop();
            }
            if buf.is_empty() {
                continue;
            }
            let bytes = std::mem::take(buf);
            let s = String::from_utf8(bytes)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
            return Ok(Some(s));
        }
    }
}

struct WorkerHandle {
    stdin_tx: Mutex<Option<mpsc::Sender<String>>>,
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>,
    is_streaming: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
    guardian: Arc<Mutex<Option<ProcessGuardian>>>,
    exited_rx: Mutex<Option<oneshot::Receiver<()>>>,
}

struct PrewarmedSlot {
    cwd_key: String,
    trust_args: Vec<String>,
    handle: Arc<WorkerHandle>,
    thread_id: Arc<StdRwLock<String>>,
    claimed: Arc<AtomicBool>,
    alive: Arc<AtomicBool>,
    #[cfg(test)]
    pid: Option<u32>,
}

enum WorkerRegistration {
    Claimed(String),
    Prewarmed {
        cwd_key: String,
        trust_args: Vec<String>,
    },
}

pub struct RpcManager {
    sink: Arc<dyn RpcSink>,
    workers: Arc<Mutex<HashMap<String, Arc<WorkerHandle>>>>,
    prewarmed: Arc<Mutex<Option<PrewarmedSlot>>>,
}

impl RpcManager {
    pub fn new(sink: Arc<dyn RpcSink>) -> Self {
        Self {
            sink,
            workers: Arc::new(Mutex::new(HashMap::new())),
            prewarmed: Arc::new(Mutex::new(None)),
        }
    }

    pub async fn has_worker(&self, thread_id: &str) -> bool {
        self.workers.lock().await.contains_key(thread_id)
    }

    #[cfg(test)]
    pub async fn prewarmed_pid_for_test(&self) -> Option<u32> {
        self.prewarmed
            .lock()
            .await
            .as_ref()
            .filter(|s| s.alive.load(Ordering::SeqCst))
            .and_then(|s| s.pid)
    }

    async fn spawn_worker_handle(
        &self,
        resolved: &ResolvedPi,
        opts: &RpcStartOptions,
        thread_id_cell: Arc<StdRwLock<String>>,
        claimed: Arc<AtomicBool>,
        alive: Arc<AtomicBool>,
        registration: WorkerRegistration,
    ) -> Result<Arc<WorkerHandle>, String> {
        let mut cmd = Command::new(&resolved.program);
        cmd.args(&resolved.prefix_args);
        cmd.args(["--mode", "rpc"]);
        if opts.no_session {
            cmd.arg("--no-session");
        } else if let Some(fork_from) = &opts.fork_from {
            cmd.arg("--fork").arg(fork_from);
        } else if let Some(session_file) = &opts.session_file {
            cmd.arg("--session").arg(session_file);
        }
        if let Some(name) = &opts.initial_name {
            if !name.trim().is_empty() {
                cmd.arg("--name").arg(name);
            }
        }
        for arg in &opts.trust_args {
            cmd.arg(arg);
        }
        for (k, v) in &resolved.extra_env {
            cmd.env(k, v);
        }
        cmd.current_dir(&opts.cwd);
        cmd.stdin(Stdio::piped());
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        cmd.kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn Pi RPC process: {e}"))?;

        let pid = child.id();
        let guardian = ProcessGuardian::new()?;
        if let Some(p) = pid {
            let _ = guardian.assign_pid(p);
        }

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to acquire child stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to acquire child stdout".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Failed to acquire child stderr".to_string())?;

        let (stdin_tx, mut stdin_rx) = mpsc::channel::<String>(256);
        let pending: Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let is_streaming = Arc::new(AtomicBool::new(false));
        let stderr_ring: Arc<Mutex<VecDeque<String>>> =
            Arc::new(Mutex::new(VecDeque::with_capacity(STDERR_RING_CAPACITY)));
        let child_arc = Arc::new(Mutex::new(Some(child)));
        let guardian_arc = Arc::new(Mutex::new(Some(guardian)));
        let (exited_tx, exited_rx) = oneshot::channel::<()>();

        let handle = Arc::new(WorkerHandle {
            stdin_tx: Mutex::new(Some(stdin_tx)),
            pending: pending.clone(),
            is_streaming: is_streaming.clone(),
            child: child_arc.clone(),
            guardian: guardian_arc.clone(),
            exited_rx: Mutex::new(Some(exited_rx)),
        });

        // Register into `workers` or `prewarmed` BEFORE spawning the stdout supervisor
        // so immediate child crashes can never race ahead of map registration.
        match registration {
            WorkerRegistration::Claimed(tid) => {
                self.workers.lock().await.insert(tid, handle.clone());
            }
            WorkerRegistration::Prewarmed {
                cwd_key,
                trust_args,
            } => {
                let prev = self.prewarmed.lock().await.replace(PrewarmedSlot {
                    cwd_key,
                    trust_args,
                    handle: handle.clone(),
                    thread_id: thread_id_cell.clone(),
                    claimed: claimed.clone(),
                    alive: alive.clone(),
                    #[cfg(test)]
                    pid,
                });
                if let Some(old) = prev {
                    tokio::spawn(Self::close_worker_handle(old.handle));
                }
            }
        }

        // Writer task
        tokio::spawn(async move {
            while let Some(line) = stdin_rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                if stdin.write_all(b"\n").await.is_err() {
                    break;
                }
                if stdin.flush().await.is_err() {
                    break;
                }
            }
            let _ = stdin.shutdown().await;
        });

        // Stderr reader task — raw byte drain with lossy UTF-8 so non-UTF-8 locales never deadlock pipes
        let ring_clone = stderr_ring.clone();
        let stderr_handle = tokio::spawn(async move {
            let mut reader = BufReader::new(stderr);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if buf.last() == Some(&b'\n') {
                            buf.pop();
                        }
                        if buf.last() == Some(&b'\r') {
                            buf.pop();
                        }
                        if buf.is_empty() {
                            continue;
                        }
                        let line = String::from_utf8_lossy(&buf).into_owned();
                        let mut ring = ring_clone.lock().await;
                        if ring.len() >= STDERR_RING_CAPACITY {
                            ring.pop_front();
                        }
                        ring.push_back(line);
                    }
                }
            }
        });

        // Stdout reader & lifecycle supervisor task
        let sink = self.sink.clone();
        let workers_map = self.workers.clone();
        let prewarmed_slot = self.prewarmed.clone();
        let handle_ref = handle.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            loop {
                let line = match RpcFrameReader::read_next_frame(&mut reader, &mut buf).await {
                    Ok(Some(l)) => l,
                    Ok(None) => break,
                    Err(e) if e.kind() == io::ErrorKind::InvalidData => {
                        continue;
                    }
                    Err(_) => break,
                };
                let Ok(val) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let rec_type = val.get("type").and_then(Value::as_str).unwrap_or("");
                if rec_type == "response" {
                    if let Some(id) = val.get("id").and_then(Value::as_str) {
                        if let Some(tx) = pending.lock().await.remove(id) {
                            let _ = tx.send(val);
                            continue;
                        }
                    }
                    if claimed.load(Ordering::SeqCst) {
                        let tid = thread_id_cell.read().unwrap().clone();
                        sink.emit_rpc_event(&tid, val);
                    }
                } else if rec_type == "extension_ui_request" {
                    if claimed.load(Ordering::SeqCst) {
                        let tid = thread_id_cell.read().unwrap().clone();
                        sink.emit_ext_ui(&tid, val);
                    }
                } else {
                    match rec_type {
                        "agent_start" => is_streaming.store(true, Ordering::SeqCst),
                        "agent_settled" => is_streaming.store(false, Ordering::SeqCst),
                        _ => {}
                    }
                    if claimed.load(Ordering::SeqCst) {
                        let tid = thread_id_cell.read().unwrap().clone();
                        sink.emit_rpc_event(&tid, val);
                    }
                }
            }

            // Stdout closed: wait for stderr drain and child exit status
            let _ = stderr_handle.await;
            let exit_code = if let Some(mut child) = child_arc.lock().await.take() {
                child.wait().await.ok().and_then(|s| s.code())
            } else {
                None
            };
            alive.store(false, Ordering::SeqCst);
            is_streaming.store(false, Ordering::SeqCst);

            // Fail any outstanding correlated requests
            let mut pend = pending.lock().await;
            for (_, tx) in pend.drain() {
                let _ = tx.send(serde_json::json!({
                    "type": "response",
                    "command": "disconnected",
                    "success": false,
                    "error": "Pi RPC worker exited before responding"
                }));
            }
            drop(pend);

            let tail: Vec<String> = stderr_ring.lock().await.iter().cloned().collect();
            if claimed.load(Ordering::SeqCst) {
                let tid = thread_id_cell.read().unwrap().clone();
                let was_still_registered = workers_map.lock().await.remove(&tid).is_some();
                if was_still_registered {
                    sink.emit_worker_exit(&tid, exit_code, tail);
                }
            } else {
                // Silent cleanup for unclaimed prewarmed worker exits
                let mut slot = prewarmed_slot.lock().await;
                if slot
                    .as_ref()
                    .map(|s| Arc::ptr_eq(&s.handle, &handle_ref))
                    .unwrap_or(false)
                {
                    slot.take();
                }
            }
            let _ = guardian_arc.lock().await.take();
            let _ = exited_tx.send(());
        });

        Ok(handle)
    }

    pub async fn start_prewarmed(
        &self,
        resolved: &ResolvedPi,
        cwd: PathBuf,
        trust_args: Vec<String>,
    ) -> Result<(), String> {
        let cwd_key = normalize_windows_path(&cwd);
        let temp_id = format!("prewarm-{}", Uuid::new_v4());
        let opts = RpcStartOptions {
            thread_id: temp_id.clone(),
            cwd,
            session_file: None,
            fork_from: None,
            no_session: false,
            trust_args: trust_args.clone(),
            initial_name: None,
        };
        let thread_id_cell = Arc::new(StdRwLock::new(temp_id));
        let claimed = Arc::new(AtomicBool::new(false));
        let alive = Arc::new(AtomicBool::new(true));

        let handle = self
            .spawn_worker_handle(
                resolved,
                &opts,
                thread_id_cell,
                claimed,
                alive,
                WorkerRegistration::Prewarmed {
                    cwd_key,
                    trust_args,
                },
            )
            .await?;

        // Auto-expire unclaimed prewarmed worker after 30s so idle memory is never leaked
        let prewarmed_arc = self.prewarmed.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(PREWARM_UNCLAIMED_TTL_SECS)).await;
            let expired = {
                let mut slot = prewarmed_arc.lock().await;
                if slot
                    .as_ref()
                    .map(|s| Arc::ptr_eq(&s.handle, &handle))
                    .unwrap_or(false)
                {
                    slot.take()
                } else {
                    None
                }
            };
            if let Some(s) = expired {
                Self::close_worker_handle(s.handle).await;
            }
        });

        Ok(())
    }

    async fn try_claim_slot_dekker(&self, slot: PrewarmedSlot, thread_id: &str) -> bool {
        // Standard SeqCst Dekker handshake paired with supervisor's:
        //   supervisor: alive.store(false, SeqCst) -> claimed.load(SeqCst)
        //   claimer:    workers.insert -> claimed.store(true, SeqCst) -> alive.load(SeqCst)
        let mut workers = self.workers.lock().await;
        *slot.thread_id.write().unwrap() = thread_id.to_string();
        workers.insert(thread_id.to_string(), slot.handle.clone());
        slot.claimed.store(true, Ordering::SeqCst);
        if slot.alive.load(Ordering::SeqCst) {
            return true;
        }
        // Died concurrently: remove while still holding `workers` so supervisor cannot emit bogus exit
        workers.remove(thread_id);
        drop(workers);
        tokio::spawn(Self::close_worker_handle(slot.handle));
        false
    }

    pub async fn start_thread(
        &self,
        resolved: &ResolvedPi,
        opts: RpcStartOptions,
    ) -> Result<(), String> {
        if self.has_worker(&opts.thread_id).await {
            return Ok(());
        }

        // Atomically claim a matching prewarmed worker, or discard any mismatched one
        let prewarm_candidate = self.prewarmed.lock().await.take();
        if let Some(slot) = prewarm_candidate {
            let can_claim = slot.alive.load(Ordering::SeqCst)
                && !opts.no_session
                && opts.session_file.is_none()
                && opts.fork_from.is_none()
                && opts
                    .initial_name
                    .as_deref()
                    .map(|s| s.trim().is_empty())
                    .unwrap_or(true)
                && slot.cwd_key == normalize_windows_path(&opts.cwd)
                && slot.trust_args == opts.trust_args;
            if can_claim {
                if self.try_claim_slot_dekker(slot, &opts.thread_id).await {
                    return Ok(());
                }
            } else {
                tokio::spawn(Self::close_worker_handle(slot.handle));
            }
        }

        let thread_id_cell = Arc::new(StdRwLock::new(opts.thread_id.clone()));
        let claimed = Arc::new(AtomicBool::new(true));
        let alive = Arc::new(AtomicBool::new(true));
        self.spawn_worker_handle(
            resolved,
            &opts,
            thread_id_cell,
            claimed,
            alive,
            WorkerRegistration::Claimed(opts.thread_id.clone()),
        )
        .await?;

        Ok(())
    }

    pub async fn send_command(&self, thread_id: &str, mut cmd: Value) -> Result<Value, String> {
        let worker = self
            .workers
            .lock()
            .await
            .get(thread_id)
            .cloned()
            .ok_or_else(|| format!("No active RPC worker for thread {thread_id}"))?;

        let req_id = cmd
            .get("id")
            .and_then(Value::as_str)
            .map(String::from)
            .unwrap_or_else(|| format!("qp-{}", Uuid::new_v4()));
        if let Some(obj) = cmd.as_object_mut() {
            obj.insert("id".to_string(), Value::String(req_id.clone()));
        } else {
            return Err("RPC command must be a JSON object".to_string());
        }

        let serialized =
            serde_json::to_string(&cmd).map_err(|e| format!("Failed to serialize RPC cmd: {e}"))?;
        let (tx, rx) = oneshot::channel();
        worker.pending.lock().await.insert(req_id.clone(), tx);

        let sender = worker
            .stdin_tx
            .lock()
            .await
            .clone()
            .ok_or_else(|| format!("Worker {thread_id} stdin is closed"))?;

        if let Err(e) = sender.send(serialized).await {
            worker.pending.lock().await.remove(&req_id);
            return Err(format!("Failed to write to worker {thread_id}: {e}"));
        }

        rx.await
            .map_err(|_| format!("Worker {thread_id} dropped pending response"))
    }

    pub async fn respond_extension_ui(
        &self,
        thread_id: &str,
        response: Value,
    ) -> Result<(), String> {
        let worker = self
            .workers
            .lock()
            .await
            .get(thread_id)
            .cloned()
            .ok_or_else(|| format!("No active RPC worker for thread {thread_id}"))?;
        let serialized = serde_json::to_string(&response)
            .map_err(|e| format!("Failed to serialize ext_ui response: {e}"))?;
        let sender = worker
            .stdin_tx
            .lock()
            .await
            .clone()
            .ok_or_else(|| format!("Worker {thread_id} stdin is closed"))?;
        sender
            .send(serialized)
            .await
            .map_err(|e| format!("Failed to send ext_ui response: {e}"))
    }

    async fn close_worker_handle(worker: Arc<WorkerHandle>) {
        // Signal orderly shutdown via stdin EOF
        let _ = worker.stdin_tx.lock().await.take();
        if let Some(rx) = worker.exited_rx.lock().await.take() {
            let _ = tokio::time::timeout(Duration::from_secs(5), rx).await;
        }
        // Fallback: drop Job Object + kill child if still alive
        if let Some(mut child) = worker.child.lock().await.take() {
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
        let _ = worker.guardian.lock().await.take();
    }

    pub async fn close_thread(&self, thread_id: &str) -> Result<(), String> {
        let maybe_worker = self.workers.lock().await.remove(thread_id);
        if let Some(worker) = maybe_worker {
            Self::close_worker_handle(worker).await;
        }
        Ok(())
    }

    pub async fn list_streaming_threads(&self) -> Vec<String> {
        let map = self.workers.lock().await;
        let mut out: Vec<String> = map
            .iter()
            .filter(|(_, w)| w.is_streaming.load(Ordering::SeqCst))
            .map(|(id, _)| id.clone())
            .collect();
        out.sort();
        out
    }

    pub async fn shutdown_idle_workers(&self) -> Vec<String> {
        // Atomically check is_streaming and remove idle workers in a single lock acquisition (no TOCTOU race)
        let to_close: Vec<(String, Arc<WorkerHandle>)> = {
            let mut map = self.workers.lock().await;
            let idle_ids: Vec<String> = map
                .iter()
                .filter(|(_, w)| !w.is_streaming.load(Ordering::SeqCst))
                .map(|(id, _)| id.clone())
                .collect();
            let mut drained = Vec::with_capacity(idle_ids.len());
            for id in idle_ids {
                if let Some(worker) = map.remove(&id) {
                    drained.push((id, worker));
                }
            }
            drained
        };
        let mut closed = Vec::with_capacity(to_close.len());
        for (id, worker) in to_close {
            Self::close_worker_handle(worker).await;
            closed.push(id);
        }
        closed.sort();
        closed
    }

    pub async fn shutdown_all(&self) {
        if let Some(slot) = self.prewarmed.lock().await.take() {
            Self::close_worker_handle(slot.handle).await;
        }
        let all: Vec<Arc<WorkerHandle>> = {
            let mut map = self.workers.lock().await;
            map.drain().map(|(_, w)| w).collect()
        };
        for worker in all {
            Self::close_worker_handle(worker).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pi_resolver::PiResolutionSource;
    use serde_json::json;
    use std::pin::Pin;
    use std::sync::Mutex as StdMutex;
    use std::task::{Context, Poll};
    use tokio::io::{AsyncRead, BufReader, ReadBuf};

    struct ChunkedReader {
        data: Vec<u8>,
        pos: usize,
        chunk: usize,
    }

    impl AsyncRead for ChunkedReader {
        fn poll_read(
            mut self: Pin<&mut Self>,
            _cx: &mut Context<'_>,
            buf: &mut ReadBuf<'_>,
        ) -> Poll<io::Result<()>> {
            if self.pos >= self.data.len() {
                return Poll::Ready(Ok(()));
            }
            let end = (self.pos + self.chunk).min(self.data.len());
            let take = end.min(self.pos + buf.remaining());
            buf.put_slice(&self.data[self.pos..take]);
            self.pos = take;
            Poll::Ready(Ok(()))
        }
    }

    #[derive(Default)]
    struct TestSink {
        events: StdMutex<Vec<(String, Value)>>,
        ext_ui: StdMutex<Vec<(String, Value)>>,
        exits: StdMutex<Vec<(String, Option<i32>, Vec<String>)>>,
    }

    impl RpcSink for TestSink {
        fn emit_rpc_event(&self, thread_id: &str, event: Value) {
            self.events
                .lock()
                .unwrap()
                .push((thread_id.to_string(), event));
        }
        fn emit_ext_ui(&self, thread_id: &str, request: Value) {
            self.ext_ui
                .lock()
                .unwrap()
                .push((thread_id.to_string(), request));
        }
        fn emit_worker_exit(
            &self,
            thread_id: &str,
            exit_code: Option<i32>,
            stderr_tail: Vec<String>,
        ) {
            self.exits
                .lock()
                .unwrap()
                .push((thread_id.to_string(), exit_code, stderr_tail));
        }
    }

    fn mock_node_pi(script: &str) -> ResolvedPi {
        ResolvedPi {
            program: PathBuf::from("node"),
            prefix_args: vec!["-e".to_string(), script.to_string(), "--".to_string()],
            extra_env: Vec::new(),
            version: Some("1.12.0".to_string()),
            source: PiResolutionSource::Override,
        }
    }

    #[tokio::test]
    async fn test_frame_reader_preserves_u2028_u2029_crlf_and_split_multibyte_utf8() {
        let payload = format!("{{\"text\":\"冷曜星轨\u{2028}line2\u{2029}line3\"}}\r\n{{\"ok\":true}}\n");
        let reader = ChunkedReader {
            data: payload.into_bytes(),
            pos: 0,
            chunk: 3,
        };
        let mut buf_reader = BufReader::new(reader);
        let mut scratch = Vec::new();

        let f1 = RpcFrameReader::read_next_frame(&mut buf_reader, &mut scratch)
            .await
            .unwrap()
            .unwrap();
        let v1: Value = serde_json::from_str(&f1).unwrap();
        assert_eq!(v1["text"], "冷曜星轨\u{2028}line2\u{2029}line3");

        let f2 = RpcFrameReader::read_next_frame(&mut buf_reader, &mut scratch)
            .await
            .unwrap()
            .unwrap();
        let v2: Value = serde_json::from_str(&f2).unwrap();
        assert_eq!(v2["ok"], true);

        let f3 = RpcFrameReader::read_next_frame(&mut buf_reader, &mut scratch)
            .await
            .unwrap();
        assert!(f3.is_none());
    }

    #[tokio::test]
    async fn test_rpc_manager_correlates_out_of_order_responses_routes_ext_ui_and_tracks_streaming() {
        let script = r#"
let buf = Buffer.alloc(0);
let held = null;
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let idx;
  while ((idx = buf.indexOf(10)) !== -1) {
    const line = buf.subarray(0, idx).toString('utf8').replace(/\r$/, '');
    buf = buf.subarray(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.type === 'hold') {
      held = msg.id;
    } else if (msg.type === 'fast') {
      process.stdout.write(JSON.stringify({ id: msg.id, type: 'response', command: 'fast', success: true, data: { v: 2 } }) + '\n');
      if (held) {
        process.stdout.write(JSON.stringify({ id: held, type: 'response', command: 'hold', success: true, data: { v: 1 } }) + '\n');
        held = null;
      }
    } else if (msg.type === 'prompt') {
      process.stdout.write(JSON.stringify({ id: msg.id, type: 'response', command: 'prompt', success: true, data: { disposition: 'started' } }) + '\n');
      process.stdout.write(JSON.stringify({ type: 'agent_start' }) + '\n');
      process.stdout.write(JSON.stringify({ type: 'extension_ui_request', id: 'ui-1', method: 'confirm', title: 'Allow?' }) + '\n');
    } else if (msg.type === 'extension_ui_response' && msg.id === 'ui-1') {
      process.stdout.write(JSON.stringify({ type: 'agent_end', willRetry: true }) + '\n');
      setTimeout(() => {
        process.stdout.write(JSON.stringify({ type: 'agent_settled', aborted: false }) + '\n');
      }, 120);
    }
  }
});
process.stdin.on('end', () => process.exit(0));
"#;
        let sink = Arc::new(TestSink::default());
        let mgr = RpcManager::new(sink.clone());
        let resolved = mock_node_pi(script);
        mgr.start_thread(
            &resolved,
            RpcStartOptions {
                thread_id: "t1".into(),
                cwd: std::env::current_dir().unwrap(),
                session_file: None,
                fork_from: None,
                no_session: true,
                trust_args: vec![],
                initial_name: None,
            },
        )
        .await
        .unwrap();

        let (r1, r2) = tokio::join!(
            mgr.send_command("t1", json!({"type": "hold"})),
            async {
                tokio::time::sleep(Duration::from_millis(40)).await;
                mgr.send_command("t1", json!({"type": "fast"})).await
            }
        );
        assert_eq!(r1.unwrap()["data"]["v"], 1);
        assert_eq!(r2.unwrap()["data"]["v"], 2);

        let pr = mgr
            .send_command("t1", json!({"type": "prompt", "message": "hi"}))
            .await
            .unwrap();
        assert_eq!(pr["data"]["disposition"], "started");

        tokio::time::sleep(Duration::from_millis(80)).await;
        assert_eq!(mgr.list_streaming_threads().await, vec!["t1"]);
        assert_eq!(sink.ext_ui.lock().unwrap().len(), 1);

        mgr.respond_extension_ui(
            "t1",
            json!({"type": "extension_ui_response", "id": "ui-1", "confirmed": true}),
        )
        .await
        .unwrap();

        tokio::time::sleep(Duration::from_millis(40)).await;
        assert_eq!(
            mgr.list_streaming_threads().await,
            vec!["t1"],
            "must remain streaming after agent_end until agent_settled"
        );

        tokio::time::sleep(Duration::from_millis(160)).await;
        assert!(mgr.list_streaming_threads().await.is_empty());

        mgr.close_thread("t1").await.unwrap();
    }

    #[tokio::test]
    async fn test_rpc_manager_captures_stderr_ring_on_unexpected_crash() {
        let script = r#"
for (let i = 1; i <= 40; i++) console.error('err-line-' + i);
process.exit(2);
"#;
        let sink = Arc::new(TestSink::default());
        let mgr = RpcManager::new(sink.clone());
        mgr.start_thread(
            &mock_node_pi(script),
            RpcStartOptions {
                thread_id: "crash".into(),
                cwd: std::env::current_dir().unwrap(),
                session_file: None,
                fork_from: None,
                no_session: true,
                trust_args: vec![],
                initial_name: None,
            },
        )
        .await
        .unwrap();

        tokio::time::sleep(Duration::from_millis(250)).await;
        let exits = sink.exits.lock().unwrap();
        assert_eq!(exits.len(), 1);
        assert_eq!(exits[0].1, Some(2));
        assert_eq!(exits[0].2.len(), 30);
        assert_eq!(exits[0].2.first().unwrap(), "err-line-11");
        assert_eq!(exits[0].2.last().unwrap(), "err-line-40");
    }

    #[tokio::test]
    async fn test_shutdown_idle_workers_leaves_streaming_threads_alive() {
        let script = r#"
let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let idx;
  while ((idx = buf.indexOf(10)) !== -1) {
    const line = buf.subarray(0, idx).toString('utf8').replace(/\r$/, '');
    buf = buf.subarray(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.type === 'busy') {
      process.stdout.write(JSON.stringify({ id: msg.id, type: 'response', command: 'busy', success: true }) + '\n');
      process.stdout.write(JSON.stringify({ type: 'agent_start' }) + '\n');
    }
  }
});
process.stdin.on('end', () => process.exit(0));
"#;
        let sink = Arc::new(TestSink::default());
        let mgr = RpcManager::new(sink.clone());
        let resolved = mock_node_pi(script);
        for tid in ["idle-1", "busy-1"] {
            mgr.start_thread(
                &resolved,
                RpcStartOptions {
                    thread_id: tid.into(),
                    cwd: std::env::current_dir().unwrap(),
                    session_file: None,
                    fork_from: None,
                    no_session: true,
                    trust_args: vec![],
                    initial_name: None,
                },
            )
            .await
            .unwrap();
        }
        mgr.send_command("busy-1", json!({"type": "busy"}))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(60)).await;

        let closed = mgr.shutdown_idle_workers().await;
        assert_eq!(closed, vec!["idle-1"]);
        assert_eq!(mgr.list_streaming_threads().await, vec!["busy-1"]);

        mgr.shutdown_all().await;
    }

    #[tokio::test]
    async fn test_non_utf8_bytes_in_stderr_and_stdout_do_not_stall_drain() {
        let script = r#"
process.stderr.write(Buffer.from([0xC0, 0xAF, 0xFF, 0x0A]));
process.stderr.write('after-bad-utf8\n');
process.stdout.write(Buffer.from([0xFF, 0xFE, 0x0A]));
let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let idx;
  while ((idx = buf.indexOf(10)) !== -1) {
    const line = buf.subarray(0, idx).toString('utf8').replace(/\r$/, '');
    buf = buf.subarray(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    process.stdout.write(JSON.stringify({ id: msg.id, type: 'response', command: msg.type, success: true }) + '\n');
  }
});
process.stdin.on('end', () => process.exit(0));
"#;
        let sink = Arc::new(TestSink::default());
        let mgr = RpcManager::new(sink.clone());
        mgr.start_thread(
            &mock_node_pi(script),
            RpcStartOptions {
                thread_id: "utf8".into(),
                cwd: std::env::current_dir().unwrap(),
                session_file: None,
                fork_from: None,
                no_session: true,
                trust_args: vec![],
                initial_name: None,
            },
        )
        .await
        .unwrap();

        let resp = tokio::time::timeout(
            Duration::from_secs(3),
            mgr.send_command("utf8", json!({"type": "ping"})),
        )
        .await
        .expect("stdout must stay alive after invalid UTF-8 frame")
        .unwrap();
        assert_eq!(resp["success"], true);
        mgr.close_thread("utf8").await.unwrap();
    }

    #[tokio::test]
    async fn test_prewarmed_worker_is_claimed_atomically_on_matching_cwd_and_trust() {
        let script = r#"
let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let idx;
  while ((idx = buf.indexOf(10)) !== -1) {
    const line = buf.subarray(0, idx).toString('utf8').replace(/\r$/, '');
    buf = buf.subarray(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    process.stdout.write(JSON.stringify({ id: msg.id, type: 'response', command: msg.type, success: true, data: { pid: process.pid } }) + '\n');
    process.stdout.write(JSON.stringify({ type: 'session_info_changed', name: 'Claimed' }) + '\n');
  }
});
process.stdin.on('end', () => process.exit(0));
"#;
        let sink = Arc::new(TestSink::default());
        let mgr = RpcManager::new(sink.clone());
        let resolved = mock_node_pi(script);
        let cwd = std::env::current_dir().unwrap();

        mgr.start_prewarmed(&resolved, cwd.clone(), vec!["--approve".into()])
            .await
            .unwrap();
        let prewarm_pid = mgr.prewarmed_pid_for_test().await.expect("prewarmed pid");

        mgr.start_thread(
            &resolved,
            RpcStartOptions {
                thread_id: "t-claim".into(),
                cwd,
                session_file: None,
                fork_from: None,
                no_session: false,
                trust_args: vec!["--approve".into()],
                initial_name: None,
            },
        )
        .await
        .unwrap();

        let resp = mgr
            .send_command("t-claim", json!({"type": "get_state"}))
            .await
            .unwrap();
        assert_eq!(resp["data"]["pid"].as_u64(), Some(prewarm_pid as u64));

        tokio::time::sleep(Duration::from_millis(60)).await;
        let events = sink.events.lock().unwrap();
        assert!(events.iter().any(|(tid, ev)| tid == "t-claim" && ev["type"] == "session_info_changed"));
        drop(events);

        mgr.close_thread("t-claim").await.unwrap();
    }

    #[tokio::test]
    async fn test_prewarmed_worker_mismatch_closes_prewarm_and_unclaimed_crash_emits_no_exit() {
        let crash_script = r#"process.exit(1);"#;
        let sink = Arc::new(TestSink::default());
        let mgr = RpcManager::new(sink.clone());
        let cwd = std::env::current_dir().unwrap();

        mgr.start_prewarmed(&mock_node_pi(crash_script), cwd.clone(), vec![])
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(250)).await;
        assert!(
            sink.exits.lock().unwrap().is_empty(),
            "unclaimed prewarmed crash must not emit worker-exit"
        );

        let echo_script = r#"
let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let idx;
  while ((idx = buf.indexOf(10)) !== -1) {
    const line = buf.subarray(0, idx).toString('utf8').replace(/\r$/, '');
    buf = buf.subarray(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    process.stdout.write(JSON.stringify({ id: msg.id, type: 'response', command: msg.type, success: true, data: { pid: process.pid } }) + '\n');
  }
});
process.stdin.on('end', () => process.exit(0));
"#;
        let resolved = mock_node_pi(echo_script);
        mgr.start_prewarmed(&resolved, cwd.clone(), vec![])
            .await
            .unwrap();
        let prewarm_pid = mgr.prewarmed_pid_for_test().await.expect("prewarmed pid");

        // Mismatch due to explicit session_file -> must discard prewarmed and spawn fresh
        mgr.start_thread(
            &resolved,
            RpcStartOptions {
                thread_id: "t-fresh".into(),
                cwd: cwd.clone(),
                session_file: Some(PathBuf::from("dummy.jsonl")),
                fork_from: None,
                no_session: false,
                trust_args: vec![],
                initial_name: None,
            },
        )
        .await
        .unwrap();
        assert!(mgr.prewarmed_pid_for_test().await.is_none());
        let resp = mgr
            .send_command("t-fresh", json!({"type": "get_state"}))
            .await
            .unwrap();
        assert_ne!(resp["data"]["pid"].as_u64(), Some(prewarm_pid as u64));

        // Verify shutdown_all drains an unclaimed prewarmed worker too
        mgr.start_prewarmed(&resolved, cwd, vec![]).await.unwrap();
        assert!(mgr.prewarmed_pid_for_test().await.is_some());
        mgr.shutdown_all().await;
        assert!(mgr.prewarmed_pid_for_test().await.is_none());
    }

    #[tokio::test]
    async fn test_dekker_claim_removes_worker_when_alive_flips_false_after_claimed_store() {
        let sink = Arc::new(TestSink::default());
        let mgr = RpcManager::new(sink.clone());
        let handle = Arc::new(WorkerHandle {
            stdin_tx: Mutex::new(None),
            pending: Arc::new(Mutex::new(HashMap::new())),
            is_streaming: Arc::new(AtomicBool::new(false)),
            child: Arc::new(Mutex::new(None)),
            guardian: Arc::new(Mutex::new(None)),
            exited_rx: Mutex::new(None),
        });
        let alive = Arc::new(AtomicBool::new(false));
        let claimed = Arc::new(AtomicBool::new(false));
        let slot = PrewarmedSlot {
            cwd_key: "c:\\demo".into(),
            trust_args: vec![],
            handle,
            thread_id: Arc::new(StdRwLock::new("prewarm-1".into())),
            claimed: claimed.clone(),
            alive,
            pid: None,
        };

        let ok = mgr.try_claim_slot_dekker(slot, "t-dead").await;
        assert!(!ok, "dead slot must not be claimed");
        assert!(
            !mgr.has_worker("t-dead").await,
            "dead worker must not remain registered in workers map"
        );
        assert!(
            claimed.load(Ordering::SeqCst),
            "Dekker protocol must store claimed=true before re-checking alive"
        );
    }
}
