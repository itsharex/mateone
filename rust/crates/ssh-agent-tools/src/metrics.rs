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
    "printf 'OS=%s\\n' \"$( (grep ^PRETTY_NAME= /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '\"') || uname -sr )\"; ",
    "printf 'UPTIME=%s\\n' \"$(cut -d' ' -f1 /proc/uptime 2>/dev/null || echo 0)\"; ",
    "printf 'LOAD=%s\\n' \"$(cat /proc/loadavg 2>/dev/null || uptime | awk -F'load average[s]*:' '{print $2}' | tr ',' ' ')\"; ",
    "printf 'CORES=%s\\n' \"$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1)\"; ",
    "printf 'MEM=%s\\n' \"$(free -m 2>/dev/null | awk '/^Mem:/ {print $2\" \"$3}' || echo '0 0')\"; ",
    "printf 'DISK_BEGIN\\n'; df -hP 2>/dev/null | tail -n +2 | head -n 12; printf 'DISK_END\\n'"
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
            if cols.len() >= 6 {
                disk_mounts.push(DiskMountMetric {
                    filesystem: cols[0].to_string(),
                    size: cols[1].to_string(),
                    used: cols[2].to_string(),
                    avail: cols[3].to_string(),
                    use_pct: cols[4].to_string(),
                    mount_point: cols[5].to_string(),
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
    }
}
