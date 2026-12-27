use crate::job_object::ProcessGuardian;
use crate::pi_resolver::ResolvedPi;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    _guardian: Option<ProcessGuardian>,
}

pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl Default for PtyManager {
    fn default() -> Self {
        Self::new()
    }
}

/// Decodes a UTF-8 stream chunk while carrying incomplete trailing multibyte bytes into `pending`.
pub fn decode_utf8_stream_chunk(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                out.push_str(valid);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid_len = err.valid_up_to();
                if valid_len > 0 {
                    out.push_str(
                        std::str::from_utf8(&pending[..valid_len]).unwrap_or_default(),
                    );
                }
                match err.error_len() {
                    Some(invalid_len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..valid_len + invalid_len);
                    }
                    None => {
                        // Incomplete trailing multibyte sequence: retain for next read chunk
                        if valid_len > 0 {
                            pending.drain(..valid_len);
                        }
                        break;
                    }
                }
            }
        }
    }
    out
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn spawn<F>(
        &self,
        pty_id: String,
        cwd: &Path,
        cols: u16,
        rows: u16,
        on_data: F,
    ) -> Result<(), String>
    where
        F: Fn(String, String) + Send + 'static,
    {
        self.kill(&pty_id);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(4),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to open PTY: {e}"))?;

        #[cfg(windows)]
        let mut cmd = {
            let shell = if which_in_path("pwsh.exe") {
                "pwsh.exe"
            } else {
                "powershell.exe"
            };
            let mut c = CommandBuilder::new(shell);
            c.arg("-NoLogo");
            c
        };
        #[cfg(not(windows))]
        let mut cmd = {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string());
            CommandBuilder::new(shell)
        };
        cmd.cwd(cwd);

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn shell in PTY: {e}"))?;
        let guardian = ProcessGuardian::new().ok();
        if let (Some(g), Some(pid)) = (&guardian, child.process_id()) {
            let _ = g.assign_pid(pid);
        }

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to acquire PTY writer: {e}"))?;

        let id_clone = pty_id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let mut pending = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => {
                        if !pending.is_empty() {
                            let tail = String::from_utf8_lossy(&pending).into_owned();
                            on_data(id_clone.clone(), tail);
                        }
                        break;
                    }
                    Ok(n) => {
                        let text = decode_utf8_stream_chunk(&mut pending, &buf[..n]);
                        if !text.is_empty() {
                            on_data(id_clone.clone(), text);
                        }
                    }
                }
            }
        });

        self.sessions.lock().unwrap().insert(
            pty_id,
            PtySession {
                master: pair.master,
                writer,
                child,
                _guardian: guardian,
            },
        );
        Ok(())
    }

    pub fn write(&self, pty_id: &str, data: &str) -> Result<(), String> {
        let mut map = self.sessions.lock().unwrap();
        let sess = map
            .get_mut(pty_id)
            .ok_or_else(|| format!("PTY session {pty_id} not found"))?;
        sess.writer
            .write_all(data.as_bytes())
            .map_err(|e| format!("Failed to write to PTY: {e}"))?;
        sess.writer
            .flush()
            .map_err(|e| format!("Failed to flush PTY: {e}"))
    }

    pub fn resize(&self, pty_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let map = self.sessions.lock().unwrap();
        let sess = map
            .get(pty_id)
            .ok_or_else(|| format!("PTY session {pty_id} not found"))?;
        sess.master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to resize PTY: {e}"))
    }

    pub fn kill(&self, pty_id: &str) {
        if let Some(mut sess) = self.sessions.lock().unwrap().remove(pty_id) {
            let _ = sess.child.kill();
            let _ = sess.child.wait();
        }
    }

    pub fn kill_all(&self) {
        let mut map = self.sessions.lock().unwrap();
        for (_, mut sess) in map.drain() {
            let _ = sess.child.kill();
            let _ = sess.child.wait();
        }
    }
}

fn which_in_path(exe: &str) -> bool {
    let Some(paths) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&paths).any(|d| d.join(exe).is_file())
}

#[cfg(windows)]
fn ps_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

#[cfg(windows)]
fn encode_utf16le_base64(script: &str) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let bytes: Vec<u8> = script
        .encode_utf16()
        .flat_map(|u| u.to_le_bytes())
        .collect();
    STANDARD.encode(bytes)
}

pub fn launch_external_terminal(
    resolved: &ResolvedPi,
    cwd: &Path,
    session_file: Option<&Path>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        // Build PowerShell script using resolved Pi executable & env, passed via -EncodedCommand
        // so Windows Terminal never interprets ';' inside paths or commands.
        let mut lines = Vec::new();
        for (k, v) in &resolved.extra_env {
            lines.push(format!("$env:{k} = {}", ps_single_quote(v)));
        }
        lines.push(format!(
            "Set-Location -LiteralPath {}",
            ps_single_quote(&cwd.to_string_lossy())
        ));
        let mut args: Vec<String> = resolved
            .prefix_args
            .iter()
            .map(|a| ps_single_quote(a))
            .collect();
        if let Some(sf) = session_file {
            args.push("'--session'".to_string());
            args.push(ps_single_quote(&sf.to_string_lossy()));
        }
        let prog = ps_single_quote(&resolved.program.to_string_lossy());
        lines.push(format!("& {prog} {}", args.join(" ")));
        let encoded = encode_utf16le_base64(&lines.join("; "));

        if which_in_path("wt.exe") {
            Command::new("wt.exe")
                .args(["powershell.exe", "-NoExit", "-EncodedCommand", &encoded])
                .spawn()
                .map_err(|e| format!("Failed to launch Windows Terminal: {e}"))?;
            return Ok(());
        }
        Command::new("powershell.exe")
            .args(["-NoExit", "-EncodedCommand", &encoded])
            .current_dir(cwd)
            .spawn()
            .map_err(|e| format!("Failed to launch PowerShell: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (resolved, cwd, session_file);
        Err("External terminal launch not implemented on this OS".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_utf8_carryover_preserves_split_multibyte_chars() {
        let sample = "星轨🚀OK";
        let bytes = sample.as_bytes();
        let mut pending = Vec::new();
        let mut out = String::new();
        for chunk in bytes.chunks(2) {
            out.push_str(&decode_utf8_stream_chunk(&mut pending, chunk));
        }
        assert_eq!(out, sample);
        assert!(pending.is_empty());
    }
}
