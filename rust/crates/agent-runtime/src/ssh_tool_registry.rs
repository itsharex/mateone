use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshOpsToolDescriptor {
    pub name: &'static str,
    pub mcp_tool_name: &'static str,
    pub category: &'static str,
    pub description: &'static str,
    pub requires_review_when_high_risk: bool,
    pub supports_batch: bool,
}

/// Canonical standardized SSH & Ops tool definitions exposed to MateOne agents & workflows.
pub fn registered_ssh_ops_tools() -> Vec<SshOpsToolDescriptor> {
    vec![
        SshOpsToolDescriptor {
            name: "ssh.hosts.list",
            mcp_tool_name: "ssh_hosts_list",
            category: "inventory",
            description: "List managed SSH host assets with status and grouping metadata (zero plaintext secrets).",
            requires_review_when_high_risk: false,
            supports_batch: false,
        },
        SshOpsToolDescriptor {
            name: "ssh.metrics.collect",
            mcp_tool_name: "ssh_metrics_collect",
            category: "observability",
            description: "Collect CPU cores, load average, memory, uptime, OS info, and disk mounts from a remote host.",
            requires_review_when_high_risk: false,
            supports_batch: true,
        },
        SshOpsToolDescriptor {
            name: "ssh.logs.tail",
            mcp_tool_name: "ssh_logs_tail",
            category: "observability",
            description: "Tail file, systemd journal, or Docker container logs with injection validation and token redaction.",
            requires_review_when_high_risk: false,
            supports_batch: false,
        },
        SshOpsToolDescriptor {
            name: "ssh.services.manage",
            mcp_tool_name: "ssh_service_manage",
            category: "operations",
            description: "Query or control systemd/service units with strict allowlist name validation.",
            requires_review_when_high_risk: true,
            supports_batch: false,
        },
        SshOpsToolDescriptor {
            name: "ssh.containers.probe",
            mcp_tool_name: "ssh_containers_probe",
            category: "observability",
            description: "Inspect Docker containers and Kubernetes pod health summaries on a remote host.",
            requires_review_when_high_risk: false,
            supports_batch: true,
        },
        SshOpsToolDescriptor {
            name: "ssh.script.push_exec",
            mcp_tool_name: "ssh_script_exec",
            category: "automation",
            description: "Normalize LF endings, upload a script safely, and execute behind the Adversarial Review TOCTOU gate.",
            requires_review_when_high_risk: true,
            supports_batch: false,
        },
        SshOpsToolDescriptor {
            name: "ssh.batch.exec",
            mcp_tool_name: "ssh_batch_exec",
            category: "automation",
            description: "Execute a bounded command concurrently across multiple hosts with side-by-side results.",
            requires_review_when_high_risk: true,
            supports_batch: true,
        },
        SshOpsToolDescriptor {
            name: "ssh.review.propose",
            mcp_tool_name: "ssh_review_propose",
            category: "safety",
            description: "Run deterministic guard and adversarial red-team critique before suspending for human approval.",
            requires_review_when_high_risk: false,
            supports_batch: false,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exposes_all_standard_ssh_ops_tools() {
        let tools = registered_ssh_ops_tools();
        assert!(tools.len() >= 8);
        assert!(tools.iter().any(|t| t.name == "ssh.review.propose"));
        assert!(tools.iter().any(|t| t.name == "ssh.batch.exec"));
    }
}
