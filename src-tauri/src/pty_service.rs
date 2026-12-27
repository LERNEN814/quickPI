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
}

pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl Default for PtyManager {
    fn default() -> Self {
        Self::new()
    }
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
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&buf[..n]).to_string();
                        on_data(id_clone.clone(), text);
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

pub fn launch_external_terminal(cwd: &Path, session_file: Option<&Path>) -> Result<(), String> {
    let pi_cmd = if let Some(sf) = session_file {
        let escaped = sf.to_string_lossy().replace('\'', "''");
        format!("pi --session '{escaped}'")
    } else {
        "pi".to_string()
    };

    #[cfg(windows)]
    {
        if which_in_path("wt.exe") {
            Command::new("wt.exe")
                .args([
                    "-d",
                    &cwd.to_string_lossy(),
                    "powershell.exe",
                    "-NoExit",
                    "-Command",
                    &pi_cmd,
                ])
                .spawn()
                .map_err(|e| format!("Failed to launch Windows Terminal: {e}"))?;
            return Ok(());
        }
        Command::new("powershell.exe")
            .args(["-NoExit", "-Command", &pi_cmd])
            .current_dir(cwd)
            .spawn()
            .map_err(|e| format!("Failed to launch PowerShell: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (cwd, pi_cmd);
        Err("External terminal launch not implemented on this OS".to_string())
    }
}
