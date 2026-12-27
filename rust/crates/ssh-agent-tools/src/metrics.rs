use serde::{Deserialize, Serialize};

use crate::executor::{OpsToolError, RemoteCommandExecutor};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskMountMetric {
    pub filesystem: String,
    pub mount_point: String,
    pub size: String,
    pub used: String,
    pub avail: String,
    pub use_pct: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostMetrics {
    pub hostname: String,
    pub os_pretty: String,
    pub uptime_secs: u64,
    pub load_avg: [f64; 3],
    pub mem_total_mb: u64,
    pub mem_used_mb: u64,
    pub cpu_cores: u32,
    pub disk_mounts: Vec<DiskMountMetric>,
}

pub const METRICS_PROBE_CMD: &str = concat!(
    "printf 'HOSTNAME=%s\\n' \"$(hostname 2>/dev/null || echo unknown)\"; ",
    "if [ -f /etc/os-release ]; then ",
    "printf 'OS=%s\\n' \"$(grep ^PRETTY_NAME= /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '\"')\"; ",
    "elif command -v sw_vers >/dev/null 2>&1; then ",
    "printf 'OS=%s %s\\n' \"$(sw_vers -productName 2>/dev/null)\" \"$(sw_vers -productVersion 2>/dev/null)\"; ",
    "else printf 'OS=%s\\n' \"$(uname -sr)\"; fi; ",
    "if [ -r /proc/uptime ]; then ",
    "printf 'UPTIME=%s\\n' \"$(cut -d' ' -f1 /proc/uptime)\"; ",
    "else ",
    "bt=\"$(sysctl -n kern.boottime 2>/dev/null | awk -F'[= ,]+' '{for(i=1;i<=NF;i++) if($i==\"sec\") print $(i+1)}')\"; ",
    "now=\"$(date +%s)\"; ",
    "if [ -n \"$bt\" ]; then printf 'UPTIME=%s\\n' \"$((now - bt))\"; else printf 'UPTIME=0\\n'; fi; fi; ",
    "printf 'LOAD=%s\\n' \"$(cat /proc/loadavg 2>/dev/null || uptime | awk -F'load average[s]*:' '{print $2}' | tr ',' ' ')\"; ",
    "printf 'CORES=%s\\n' \"$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1)\"; ",
    "if command -v free >/dev/null 2>&1; then ",
    "printf 'MEM=%s\\n' \"$(free -m 2>/dev/null | awk '/^Mem:/ {print $2\" \"$3}')\"; ",
    "elif command -v sysctl >/dev/null 2>&1 && command -v vm_stat >/dev/null 2>&1; then ",
    "tot=\"$(sysctl -n hw.memsize 2>/dev/null || echo 0)\"; ",
    "tot_mb=\"$((tot / 1048576))\"; ",
    "psize=\"$(sysctl -n hw.pagesize 2>/dev/null || echo 4096)\"; ",
    "used_pages=\"$(vm_stat 2>/dev/null | awk '/Pages (active|wired down|occupied by compressor):/ {gsub(/\\./,\"\",$NF); s+=$NF} END {print s+0}')\"; ",
    "used_mb=\"$((used_pages * psize / 1048576))\"; ",
    "printf 'MEM=%s %s\\n' \"$tot_mb\" \"$used_mb\"; ",
    "else printf 'MEM=0 0\\n'; fi; ",
    "printf 'DISK_BEGIN\\n'; (df -P -h 2>/dev/null || df -hP 2>/dev/null) | tail -n +2 | head -n 16; printf 'DISK_END\\n'"
);

pub fn parse_host_metrics(raw: &str) -> HostMetrics {
    let mut hostname = "unknown".to_string();
    let mut os_pretty = "unknown".to_string();
    let mut uptime_secs = 0u64;
    let mut load_avg = [0.0f64; 3];
    let mut mem_total_mb = 0u64;
    let mut mem_used_mb = 0u64;
    let mut cpu_cores = 1u32;
    let mut disk_mounts = Vec::new();
    let mut in_disk = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed == "DISK_BEGIN" {
            in_disk = true;
            continue;
        }
        if trimmed == "DISK_END" {
            in_disk = false;
            continue;
        }
        if in_disk {
            let cols: Vec<&str> = trimmed.split_whitespace().collect();
            if cols.len() >= 6 && cols[0] != "map" && cols[4].ends_with('%') {
                disk_mounts.push(DiskMountMetric {
                    filesystem: cols[0].to_string(),
                    size: cols[1].to_string(),
                    used: cols[2].to_string(),
                    avail: cols[3].to_string(),
                    use_pct: cols[4].to_string(),
                    mount_point: cols[5..].join(" "),
                });
            }
            continue;
        }
        if let Some(v) = trimmed.strip_prefix("HOSTNAME=") {
            if !v.trim().is_empty() {
                hostname = v.trim().to_string();
            }
        } else if let Some(v) = trimmed.strip_prefix("OS=") {
            if !v.trim().is_empty() {
                os_pretty = v.trim().to_string();
            }
        } else if let Some(v) = trimmed.strip_prefix("UPTIME=") {
            if let Ok(f) = v.trim().parse::<f64>() {
                uptime_secs = f.max(0.0) as u64;
            }
        } else if let Some(v) = trimmed.strip_prefix("LOAD=") {
            for (i, val) in v
                .split_whitespace()
                .filter_map(|t| t.parse::<f64>().ok())
                .take(3)
                .enumerate()
            {
                load_avg[i] = val;
            }
        } else if let Some(v) = trimmed.strip_prefix("CORES=") {
            if let Ok(c) = v.trim().parse::<u32>() {
                cpu_cores = c.max(1);
            }
        } else if let Some(v) = trimmed.strip_prefix("MEM=") {
            let parts: Vec<u64> = v
                .split_whitespace()
                .filter_map(|t| t.parse::<u64>().ok())
                .collect();
            if let Some(&tot) = parts.first() {
                mem_total_mb = tot;
            }
            if let Some(&used) = parts.get(1) {
                mem_used_mb = used;
            }
        }
    }

    HostMetrics {
        hostname,
        os_pretty,
        uptime_secs,
        load_avg,
        mem_total_mb,
        mem_used_mb,
        cpu_cores,
        disk_mounts,
    }
}

pub async fn collect_host_metrics(
    exec: &dyn RemoteCommandExecutor,
    host_id: &str,
) -> Result<HostMetrics, OpsToolError> {
    let out = exec
        .exec_bounded(host_id, METRICS_PROBE_CMD, 15, 32 * 1024)
        .await?;
    Ok(parse_host_metrics(&out.stdout))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_host_metrics_probe_output() {
        let sample = "\
HOSTNAME=web-01
OS=Ubuntu 24.04.1 LTS
UPTIME=12345.67
LOAD=0.42 0.31 0.19 1/240 999
CORES=8
MEM=16384 4096
DISK_BEGIN
/dev/sda1 100G 40G 60G 40% /
DISK_END
";
        let m = parse_host_metrics(sample);
        assert_eq!(m.hostname, "web-01");
        assert_eq!(m.cpu_cores, 8);
        assert_eq!(m.mem_total_mb, 16384);
        assert_eq!(m.mem_used_mb, 4096);
        assert_eq!(m.disk_mounts.len(), 1);
        assert_eq!(m.disk_mounts[0].use_pct, "40%");

        // Verify macOS/BSD automount line ("map auto_home") is skipped cleanly.
        let mac_sample = "\
HOSTNAME=mbp-m3.local
OS=macOS 26.5.1
UPTIME=15200
LOAD=2.10 1.85 1.70
CORES=14
MEM=36864 18432
DISK_BEGIN
/dev/disk3s3s1 1.8Ti 12Gi 149Gi 8% /
map auto_home 0Bi 0Bi 0Bi 100% /System/Volumes/Data/home
DISK_END
";
        let mm = parse_host_metrics(mac_sample);
        assert_eq!(mm.os_pretty, "macOS 26.5.1");
        assert_eq!(mm.uptime_secs, 15200);
        assert_eq!(mm.mem_total_mb, 36864);
        assert_eq!(mm.disk_mounts.len(), 1);
        assert_eq!(mm.disk_mounts[0].mount_point, "/");
    }
}
