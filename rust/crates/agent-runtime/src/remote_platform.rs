use std::io::{BufRead, BufReader};
use std::net::{SocketAddr, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use mateone_collections::{Mutex, RwLock};
use uuid::Uuid;

use crate::remote_access::{
    DesktopSnapshot, LocalHardwareInfo, RemoteAccessManager, TunnelStatus, UnattendedStartupStatus,
};

const NET_PROBE_TTL: Duration = Duration::from_secs(15);

#[derive(Debug, Clone)]
struct StaticHardwareFacts {
    platform: String,
    os_label: String,
    hardware_model: Option<String>,
    memory_gb: Option<u32>,
    local_username: String,
}

#[derive(Debug, Clone)]
struct DynamicNetProbe {
    lan_ipv4s: Vec<String>,
    tailscale_ip: Option<String>,
    tailscale_dns: Option<String>,
    cloudflared_available: bool,
    sshd_listening: bool,
}

static STATIC_HW: OnceLock<StaticHardwareFacts> = OnceLock::new();
static NET_PROBE_CACHE: OnceLock<RwLock<Option<(Instant, DynamicNetProbe)>>> = OnceLock::new();
static NET_REFRESHING: AtomicBool = AtomicBool::new(false);

fn net_cache() -> &'static RwLock<Option<(Instant, DynamicNetProbe)>> {
    NET_PROBE_CACHE.get_or_init(|| RwLock::new(None))
}

#[derive(Debug, Clone)]
struct TunnelRuntimeState {
    phase: String,
    public_url: Option<String>,
    error: Option<String>,
}

pub struct TunnelSupervisor {
    child: Mutex<Option<Child>>,
    status: Arc<RwLock<TunnelRuntimeState>>,
}

impl Default for TunnelSupervisor {
    fn default() -> Self {
        Self::new()
    }
}

impl TunnelSupervisor {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
            status: Arc::new(RwLock::new(TunnelRuntimeState {
                phase: "stopped".to_string(),
                public_url: None,
                error: None,
            })),
        }
    }

    pub fn status(&self, gateway_port: u16) -> TunnelStatus {
        let st = self.status.read().clone();
        TunnelStatus {
            status: st.phase,
            public_url: st.public_url,
            error: st.error,
            reverse_ssh_command: format!(
                "ssh -N -R 0.0.0.0:{gateway_port}:127.0.0.1:{gateway_port} <user>@<vps-host>"
            ),
        }
    }

    pub fn start_cloudflared(&self, gateway_port: u16) -> Result<TunnelStatus, String> {
        self.stop();
        let target = format!("http://127.0.0.1:{gateway_port}");
        let mut child = Command::new("cloudflared")
            .args(["tunnel", "--url", &target, "--no-autoupdate"])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("failed to launch cloudflared: {e}"))?;

        *self.status.write() = TunnelRuntimeState {
            phase: "starting".to_string(),
            public_url: None,
            error: None,
        };
        if let Some(stderr) = child.stderr.take() {
            let shared = Arc::clone(&self.status);
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    if let Some(url) = extract_trycloudflare_url(&line) {
                        *shared.write() = TunnelRuntimeState {
                            phase: "running".to_string(),
                            public_url: Some(url),
                            error: None,
                        };
                    }
                    if line.contains("failed to") || line.contains("ERR ") {
                        let cur = shared.read().phase.clone();
                        if cur == "starting" {
                            *shared.write() = TunnelRuntimeState {
                                phase: "error".to_string(),
                                public_url: None,
                                error: Some(line),
                            };
                        }
                    }
                }
                let mut guard = shared.write();
                if guard.phase != "error" {
                    *guard = TunnelRuntimeState {
                        phase: "stopped".to_string(),
                        public_url: None,
                        error: None,
                    };
                }
            });
        }
        *self.child.lock() = Some(child);
        Ok(self.status(gateway_port))
    }

    pub fn stop(&self) {
        if let Some(mut child) = self.child.lock().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *self.status.write() = TunnelRuntimeState {
            phase: "stopped".to_string(),
            public_url: None,
            error: None,
        };
    }
}

impl Drop for TunnelSupervisor {
    fn drop(&mut self) {
        self.stop();
    }
}

fn extract_trycloudflare_url(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let rest = &line[start..];
    let end = rest
        .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | ':' | '/')))
        .unwrap_or(rest.len());
    let candidate = rest[..end].trim_end_matches('.');
    if candidate.contains(".trycloudflare.com") {
        Some(candidate.to_string())
    } else {
        None
    }
}

pub fn detect_hostname() -> String {
    if let Ok(name) = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")) {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Ok(out) = Command::new("hostname").output() {
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !s.is_empty() {
            return s.trim_end_matches(".local").to_string();
        }
    }
    "MateOne-Device".to_string()
}

fn run_cmd_trimmed(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn static_hardware_facts() -> &'static StaticHardwareFacts {
    STATIC_HW.get_or_init(|| {
        let platform = if cfg!(target_os = "macos") {
            "macos"
        } else if cfg!(target_os = "windows") {
            "windows"
        } else {
            "linux"
        }
        .to_string();

        let os_label = if cfg!(target_os = "macos") {
            let ver = run_cmd_trimmed("sw_vers", &["-productVersion"]).unwrap_or_default();
            if ver.is_empty() {
                "macOS".to_string()
            } else {
                format!("macOS {ver}")
            }
        } else if cfg!(target_os = "windows") {
            "Windows".to_string()
        } else {
            std::fs::read_to_string("/etc/os-release")
                .ok()
                .and_then(|txt| {
                    txt.lines()
                        .find_map(|l| l.strip_prefix("PRETTY_NAME="))
                        .map(|v| v.trim_matches('"').to_string())
                })
                .unwrap_or_else(|| "Linux".to_string())
        };

        let hardware_model = if cfg!(target_os = "macos") {
            run_cmd_trimmed("sysctl", &["-n", "hw.model"])
        } else if cfg!(target_os = "linux") {
            std::fs::read_to_string("/sys/devices/virtual/dmi/id/product_name")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        } else {
            None
        };

        let memory_gb = if cfg!(target_os = "macos") {
            run_cmd_trimmed("sysctl", &["-n", "hw.memsize"])
                .and_then(|s| s.parse::<u64>().ok())
                .map(|bytes| (bytes / (1024 * 1024 * 1024)).max(1) as u32)
        } else if cfg!(target_os = "linux") {
            std::fs::read_to_string("/proc/meminfo").ok().and_then(|txt| {
                txt.lines()
                    .find_map(|l| l.strip_prefix("MemTotal:"))
                    .and_then(|rest| rest.split_whitespace().next())
                    .and_then(|kb| kb.parse::<u64>().ok())
                    .map(|kb| (kb / (1024 * 1024)).max(1) as u32)
            })
        } else {
            None
        };

        let local_username = std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .unwrap_or_else(|_| "user".to_string());

        StaticHardwareFacts {
            platform,
            os_label,
            hardware_model,
            memory_gb,
            local_username,
        }
    })
}

fn probe_dynamic_network() -> DynamicNetProbe {
    let lan_ipv4s = detect_lan_ipv4s();
    let tailscale_ip = run_cmd_trimmed("tailscale", &["ip", "-4"])
        .and_then(|s| s.lines().next().map(|l| l.trim().to_string()))
        .filter(|s| !s.is_empty());
    let tailscale_dns = if tailscale_ip.is_some() {
        run_cmd_trimmed("tailscale", &["status", "--json"]).and_then(|txt| {
            serde_json::from_str::<serde_json::Value>(&txt)
                .ok()
                .and_then(|v| {
                    v.get("Self")
                        .and_then(|s| s.get("DNSName"))
                        .and_then(serde_json::Value::as_str)
                        .map(|s| s.trim_end_matches('.').to_string())
                })
                .filter(|s| !s.is_empty())
        })
    } else {
        None
    };
    let cloudflared_available = Command::new("cloudflared")
        .arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success());
    let sshd_listening = "127.0.0.1:22"
        .parse::<SocketAddr>()
        .ok()
        .is_some_and(|addr| TcpStream::connect_timeout(&addr, Duration::from_millis(120)).is_ok());

    DynamicNetProbe {
        lan_ipv4s,
        tailscale_ip,
        tailscale_dns,
        cloudflared_available,
        sshd_listening,
    }
}

fn build_hw_info(facts: &StaticHardwareFacts, net: &DynamicNetProbe) -> LocalHardwareInfo {
    LocalHardwareInfo {
        platform: facts.platform.clone(),
        os_label: facts.os_label.clone(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        hardware_model: facts.hardware_model.clone(),
        memory_gb: facts.memory_gb,
        local_network_authorized: !net.lan_ipv4s.is_empty(),
        lan_ipv4s: net.lan_ipv4s.clone(),
        tailscale_ip: net.tailscale_ip.clone(),
        tailscale_dns: net.tailscale_dns.clone(),
        cloudflared_available: net.cloudflared_available,
        sshd_listening: net.sshd_listening,
        local_username: facts.local_username.clone(),
    }
}

pub fn probe_local_hardware() -> LocalHardwareInfo {
    let facts = static_hardware_facts();
    if let Some((ts, ref cached)) = *net_cache().read() {
        if ts.elapsed() < NET_PROBE_TTL {
            return build_hw_info(facts, cached);
        }
    }
    let fresh = probe_dynamic_network();
    *net_cache().write() = Some((Instant::now(), fresh.clone()));
    build_hw_info(facts, &fresh)
}

fn refresh_net_cache_blocking() -> DynamicNetProbe {
    let fresh = probe_dynamic_network();
    *net_cache().write() = Some((Instant::now(), fresh.clone()));
    fresh
}

pub fn warm_local_hardware_cache() {
    if NET_REFRESHING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    tokio::task::spawn_blocking(|| {
        let _ = static_hardware_facts();
        let _ = refresh_net_cache_blocking();
        NET_REFRESHING.store(false, Ordering::Release);
    });
}

/// Non-blocking Stale-While-Revalidate hardware probe for async Tokio handlers:
/// once warmed, ALWAYS returns immediately (<10us) while refreshing stale network
/// facts on a deduplicated background blocking task.
pub async fn probe_local_hardware_cached() -> LocalHardwareInfo {
    if let Some(facts) = STATIC_HW.get() {
        if let Some((ts, ref cached)) = *net_cache().read() {
            let info = build_hw_info(facts, cached);
            if ts.elapsed() >= NET_PROBE_TTL {
                warm_local_hardware_cache();
            }
            return info;
        }
    }
    tokio::task::spawn_blocking(probe_local_hardware)
        .await
        .unwrap_or_else(|_| LocalHardwareInfo {
            platform: std::env::consts::OS.to_string(),
            os_label: std::env::consts::OS.to_string(),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            hardware_model: None,
            memory_gb: None,
            local_network_authorized: false,
            lan_ipv4s: Vec::new(),
            tailscale_ip: None,
            tailscale_dns: None,
            cloudflared_available: false,
            sshd_listening: false,
            local_username: "user".to_string(),
        })
}

fn is_virtual_proxy_ipv4(ip: &str) -> bool {
    ip.starts_with("198.18.") || ip.starts_with("198.19.")
}

fn lan_ipv4_priority(ip: &str) -> u8 {
    if ip.starts_with("192.168.") {
        0
    } else if ip.starts_with("10.") {
        1
    } else if let Some(rest) = ip.strip_prefix("172.") {
        let second = rest
            .split('.')
            .next()
            .and_then(|s| s.parse::<u8>().ok())
            .unwrap_or(0);
        if (16..=31).contains(&second) { 2 } else { 3 }
    } else {
        3
    }
}

fn detect_lan_ipv4s() -> Vec<String> {
    let mut ips = Vec::new();
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if !ip.starts_with("127.")
                    && !ip.starts_with("0.")
                    && !is_virtual_proxy_ipv4(&ip)
                {
                    ips.push(ip);
                }
            }
        }
    }
    #[cfg(unix)]
    {
        if let Some(out) = run_cmd_trimmed("ifconfig", &[]) {
            for line in out.lines() {
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix("inet ") {
                    if let Some(ip) = rest.split_whitespace().next() {
                        let is_valid = !ip.starts_with("127.")
                            && !ip.starts_with("169.254.")
                            && !ip.starts_with("100.64.")
                            && !is_virtual_proxy_ipv4(ip)
                            && !ips.iter().any(|x| x == ip);
                        if is_valid {
                            ips.push(ip.to_string());
                        }
                    }
                }
            }
        }
    }
    ips.sort_by_key(|ip| lan_ipv4_priority(ip));
    ips
}

pub fn user_home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

pub fn unattended_config_path(base_home: &Path) -> (String, PathBuf) {
    if cfg!(target_os = "macos") {
        (
            "macOS LaunchAgent".to_string(),
            base_home
                .join("Library")
                .join("LaunchAgents")
                .join("vip.mate.mateone.daemon.plist"),
        )
    } else if cfg!(target_os = "windows") {
        (
            "Windows Startup".to_string(),
            base_home
                .join("AppData")
                .join("Roaming")
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
                .join("Startup")
                .join("mateone-daemon.cmd"),
        )
    } else {
        (
            "systemd user service".to_string(),
            base_home
                .join(".config")
                .join("systemd")
                .join("user")
                .join("mateone-daemon.service"),
        )
    }
}

pub fn unattended_status_in_dir(base_home: &Path) -> UnattendedStartupStatus {
    let (mechanism, path) = unattended_config_path(base_home);
    let bin = resolve_mateone_binary();
    UnattendedStartupStatus {
        installed: path.exists(),
        platform: std::env::consts::OS.to_string(),
        mechanism,
        config_path: path.display().to_string(),
        binary_path: bin,
    }
}

/// Installs OS autostart launching `mateone daemon`. The runtime automatically starts the
/// authenticated `RemoteGatewayManager` on the configured port whenever `gateway_enabled` is true.
pub fn install_unattended_in_dir(
    base_home: &Path,
    _gateway_port: u16,
    binary_override: Option<&str>,
) -> Result<UnattendedStartupStatus, String> {
    let (mechanism, path) = unattended_config_path(base_home);
    let binary = binary_override
        .map(str::to_string)
        .unwrap_or_else(resolve_mateone_binary);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {e}"))?;
    }
    let content = if cfg!(target_os = "macos") {
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
             <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
             <plist version=\"1.0\"><dict>\n\
             <key>Label</key><string>vip.mate.mateone.daemon</string>\n\
             <key>ProgramArguments</key><array>\n\
             <string>{binary}</string><string>daemon</string>\n\
             </array>\n\
             <key>RunAtLoad</key><true/>\n\
             <key>KeepAlive</key><true/>\n\
             </dict></plist>\n"
        )
    } else if cfg!(target_os = "windows") {
        format!("@echo off\r\nstart \"\" /B \"{binary}\" daemon\r\n")
    } else {
        format!(
            "[Unit]\nDescription=MateOne Unattended Remote Daemon\nAfter=network-online.target\n\n\
             [Service]\nExecStart=\"{binary}\" daemon\n\
             Restart=always\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n"
        )
    };
    std::fs::write(&path, content).map_err(|e| format!("write autostart file failed: {e}"))?;
    Ok(UnattendedStartupStatus {
        installed: true,
        platform: std::env::consts::OS.to_string(),
        mechanism,
        config_path: path.display().to_string(),
        binary_path: binary,
    })
}

pub fn uninstall_unattended_in_dir(base_home: &Path) -> Result<UnattendedStartupStatus, String> {
    let (mechanism, path) = unattended_config_path(base_home);
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("remove autostart file failed: {e}"))?;
    }
    Ok(UnattendedStartupStatus {
        installed: false,
        platform: std::env::consts::OS.to_string(),
        mechanism,
        config_path: path.display().to_string(),
        binary_path: resolve_mateone_binary(),
    })
}

fn resolve_mateone_binary() -> String {
    std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| "mateone".to_string())
}

pub fn parse_mac_address(mac_raw: &str) -> Result<[u8; 6], String> {
    let cleaned = mac_raw.trim().replace([':', '-', '.'], "");
    if cleaned.len() != 12 {
        return Err("MAC address must contain 12 hex digits".to_string());
    }
    let bytes = hex::decode(&cleaned).map_err(|_| "MAC address contains non-hex characters".to_string())?;
    if bytes.len() != 6 {
        return Err("Invalid MAC length".to_string());
    }
    Ok([bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]])
}

pub fn build_wol_magic_packet(mac: [u8; 6]) -> [u8; 102] {
    let mut pkt = [0xFFu8; 102];
    for i in 0..16 {
        let start = 6 + i * 6;
        pkt[start..start + 6].copy_from_slice(&mac);
    }
    pkt
}

pub fn send_wol_magic_packet(mac_raw: &str, broadcast_addr: Option<&str>) -> Result<String, String> {
    let mac = parse_mac_address(mac_raw)?;
    let pkt = build_wol_magic_packet(mac);
    let target = broadcast_addr
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("255.255.255.255:9");
    let target_addr: SocketAddr = if target.contains(':') {
        target.parse()
    } else {
        format!("{target}:9").parse()
    }
    .map_err(|e| format!("invalid broadcast address: {e}"))?;
    let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| format!("UDP bind failed: {e}"))?;
    sock.set_broadcast(true)
        .map_err(|e| format!("set_broadcast failed: {e}"))?;
    sock.send_to(&pkt, target_addr)
        .map_err(|e| format!("WOL send failed: {e}"))?;
    Ok(target_addr.to_string())
}

pub fn power_command_for_os(action: &str) -> Result<(&'static str, Vec<&'static str>, String), String> {
    if cfg!(target_os = "macos") {
        match action {
            "sleep" => Ok(("pmset", vec!["sleepnow"], "pmset sleepnow".to_string())),
            "restart" => Ok((
                "osascript",
                vec!["-e", "tell app \"System Events\" to restart"],
                "osascript -e 'tell app \"System Events\" to restart'".to_string(),
            )),
            "shutdown" => Ok((
                "osascript",
                vec!["-e", "tell app \"System Events\" to shut down"],
                "osascript -e 'tell app \"System Events\" to shut down'".to_string(),
            )),
            _ => Err("INVALID_POWER_ACTION".to_string()),
        }
    } else if cfg!(target_os = "windows") {
        match action {
            "sleep" => Ok((
                "rundll32.exe",
                vec!["powrprof.dll,SetSuspendState", "0,1,0"],
                "rundll32.exe powrprof.dll,SetSuspendState 0,1,0".to_string(),
            )),
            "restart" => Ok(("shutdown", vec!["/r", "/t", "5"], "shutdown /r /t 5".to_string())),
            "shutdown" => Ok(("shutdown", vec!["/s", "/t", "5"], "shutdown /s /t 5".to_string())),
            _ => Err("INVALID_POWER_ACTION".to_string()),
        }
    } else {
        match action {
            "sleep" => Ok(("systemctl", vec!["suspend"], "systemctl suspend".to_string())),
            "restart" => Ok(("systemctl", vec!["reboot"], "systemctl reboot".to_string())),
            "shutdown" => Ok(("systemctl", vec!["poweroff"], "systemctl poweroff".to_string())),
            _ => Err("INVALID_POWER_ACTION".to_string()),
        }
    }
}

pub fn default_authorized_keys_path() -> Option<PathBuf> {
    user_home_dir().map(|h| h.join(".ssh").join("authorized_keys"))
}

pub fn authorize_peer_ssh_key_in_file(
    auth_keys_path: &Path,
    peer_id: &str,
    public_key: &str,
) -> Result<(), String> {
    let trimmed = public_key.trim();
    if trimmed.contains('\n') || trimmed.contains('\r') {
        return Err("Public key must be a single line".to_string());
    }
    let valid_prefix = trimmed.starts_with("ssh-ed25519 ")
        || trimmed.starts_with("ssh-rsa ")
        || trimmed.starts_with("ecdsa-sha2-nistp256 ")
        || trimmed.starts_with("ecdsa-sha2-nistp384 ");
    if !valid_prefix {
        return Err("Unsupported OpenSSH public key format".to_string());
    }
    let marker = format!("# mateone-peer:{peer_id}");
    if let Some(parent) = auth_keys_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir .ssh failed: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
        }
    }
    let existing = std::fs::read_to_string(auth_keys_path).unwrap_or_default();
    let mut lines: Vec<String> = existing
        .lines()
        .filter(|l| !l.contains(&marker))
        .map(str::to_string)
        .collect();
    lines.push(format!("{trimmed} {marker}"));
    let updated = format!("{}\n", lines.join("\n"));
    std::fs::write(auth_keys_path, updated).map_err(|e| format!("write authorized_keys failed: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(auth_keys_path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

pub fn revoke_peer_ssh_key_in_file(auth_keys_path: &Path, peer_id: &str) -> Result<bool, String> {
    if !auth_keys_path.exists() {
        return Ok(false);
    }
    let marker = format!("# mateone-peer:{peer_id}");
    let existing = std::fs::read_to_string(auth_keys_path)
        .map_err(|e| format!("read authorized_keys failed: {e}"))?;
    let before = existing.lines().count();
    let remaining: Vec<&str> = existing.lines().filter(|l| !l.contains(&marker)).collect();
    let changed = remaining.len() != before;
    if changed {
        let out = if remaining.is_empty() {
            String::new()
        } else {
            format!("{}\n", remaining.join("\n"))
        };
        std::fs::write(auth_keys_path, out)
            .map_err(|e| format!("write authorized_keys failed: {e}"))?;
    }
    Ok(changed)
}

pub fn capture_desktop_snapshot(mgr: &RemoteAccessManager) -> Result<DesktopSnapshot, String> {
    if !mgr.is_remote_control_enabled_fast() || !mgr.is_remote_desktop_enabled_fast() {
        return Err("REMOTE_DESKTOP_DISABLED".to_string());
    }
    let tmp_path = std::env::temp_dir().join(format!("mateone-snap-{}.jpg", Uuid::new_v4().simple()));
    let capture_res = if cfg!(target_os = "macos") {
        Command::new("screencapture")
            .args(["-x", "-t", "jpg", "-C"])
            .arg(&tmp_path)
            .status()
            .map_err(|e| format!("screencapture failed: {e}"))
    } else if cfg!(target_os = "linux") {
        Command::new("import")
            .args(["-window", "root"])
            .arg(&tmp_path)
            .status()
            .map_err(|e| format!("screen capture tool unavailable: {e}"))
    } else {
        return Err("REMOTE_DESKTOP_UNSUPPORTED_OS".to_string());
    };
    let status = capture_res?;
    if !status.success() || !tmp_path.exists() {
        let _ = std::fs::remove_file(&tmp_path);
        return Err("SCREEN_RECORDING_PERMISSION_REQUIRED".to_string());
    }
    let bytes = std::fs::read(&tmp_path).map_err(|e| format!("read snapshot failed: {e}"))?;
    let _ = std::fs::remove_file(&tmp_path);
    Ok(DesktopSnapshot {
        mime_type: "image/jpeg".to_string(),
        size_bytes: bytes.len(),
        base64_data: B64.encode(&bytes),
        captured_at_ms: Utc::now().timestamp_millis(),
    })
}
