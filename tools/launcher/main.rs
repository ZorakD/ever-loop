#![windows_subsystem = "windows"]

use std::env;
use std::net::{SocketAddr, TcpStream};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const PORT: u16 = 4310;
const URL: &str = "http://localhost:4310";

fn is_port_open(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(160)).is_ok()
}

fn find_node() -> PathBuf {
    let candidates = [
        PathBuf::from(r"C:\Program Files\nodejs\node.exe"),
        env::var_os("ProgramFiles")
            .map(|p| PathBuf::from(p).join(r"nodejs\node.exe"))
            .unwrap_or_default(),
    ];
    for c in candidates {
        if !c.as_os_str().is_empty() && c.is_file() {
            return c;
        }
    }
    PathBuf::from("node.exe")
}

fn find_npx() -> PathBuf {
    let candidates = [
        PathBuf::from(r"C:\Program Files\nodejs\npx.cmd"),
        env::var_os("ProgramFiles")
            .map(|p| PathBuf::from(p).join(r"nodejs\npx.cmd"))
            .unwrap_or_default(),
    ];
    for c in candidates {
        if !c.as_os_str().is_empty() && c.is_file() {
            return c;
        }
    }
    PathBuf::from("npx.cmd")
}

fn child_path_env() -> String {
    let node_dir = r"C:\Program Files\nodejs";
    match env::var("PATH") {
        Ok(p) => format!("{node_dir};{p}"),
        Err(_) => node_dir.to_string(),
    }
}

fn start_office_server(root: &Path) {
    let office_dir = root.join("office");
    if !office_dir.is_dir() {
        return;
    }

    let has_build = office_dir.join(r".next\BUILD_ID").is_file()
        || office_dir.join(r".next\prerender-manifest.json").is_file();

    let path_env = child_path_env();

    if !has_build {
        let npx = find_npx();
        let _ = Command::new("cmd.exe")
            .args(["/C", &npx.to_string_lossy(), "next", "build"])
            .current_dir(&office_dir)
            .env("PATH", &path_env)
            .env("NEXT_TELEMETRY_DISABLED", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }

    let node = find_node();
    // Win32 spec: pass CREATE_NO_WINDOW alone (never combined with DETACHED_PROCESS) so Windows attaches an invisible console inherited by any child process.
    let _ = Command::new(node)
        .args(["server.ts", "--auto-close"])
        .current_dir(&office_dir)
        .env("PATH", &path_env)
        .env("NEXT_TELEMETRY_DISABLED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();

    let deadline = Instant::now() + Duration::from_secs(25);
    while Instant::now() < deadline {
        if is_port_open(PORT) {
            break;
        }
        thread::sleep(Duration::from_millis(120));
    }
}

fn open_app_window() {
    let mut browsers: Vec<PathBuf> = vec![
        PathBuf::from(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        PathBuf::from(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    ];
    if let Some(local) = env::var_os("LOCALAPPDATA") {
        browsers.push(PathBuf::from(&local).join(r"Google\Chrome\Application\chrome.exe"));
        browsers.push(PathBuf::from(&local).join(r"Microsoft\Edge\Application\msedge.exe"));
    }
    browsers.push(PathBuf::from(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"));
    browsers.push(PathBuf::from(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"));

    let app_arg = format!("--app={URL}");
    for exe in browsers {
        if exe.is_file() {
            if Command::new(&exe)
                .arg(&app_arg)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .is_ok()
            {
                return;
            }
        }
    }

    let _ = Command::new("explorer.exe").arg(URL).spawn();
}

fn main() {
    let exe_path = match env::current_exe() {
        Ok(p) => p,
        Err(_) => return,
    };
    let root = match exe_path.parent() {
        Some(dir) => dir.to_path_buf(),
        None => return,
    };

    let server_only = env::args().any(|a| a == "--server-only");

    if !is_port_open(PORT) {
        start_office_server(&root);
    }

    if !server_only {
        open_app_window();
    }
}
