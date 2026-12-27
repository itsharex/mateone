use serde::{Deserialize, Serialize};

use crate::executor::{OpsToolError, RemoteCommandExecutor};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerSummary {
    pub id: String,
    pub name: String,
    pub image: String,
    pub status: String,
    pub ports: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentProbeResult {
    pub docker_available: bool,
    pub kubectl_available: bool,
    pub containers: Vec<ContainerSummary>,
    pub raw_k8s_pods: String,
}

pub const CONTAINER_PROBE_CMD: &str = concat!(
    "if command -v docker >/dev/null 2>&1; then ",
    "echo 'DOCKER=1'; docker ps -a --format '{{.ID}}|{{.Names}}|{{.Image}}|{{.Status}}|{{.Ports}}' 2>/dev/null | head -n 50; ",
    "else echo 'DOCKER=0'; fi; ",
    "echo 'K8S_BEGIN'; ",
    "if command -v kubectl >/dev/null 2>&1; then kubectl get pods -A --no-headers 2>/dev/null | head -n 50; fi; ",
    "echo 'K8S_END'"
);

pub fn parse_container_probe(raw: &str) -> DeploymentProbeResult {
    let mut docker_available = false;
    let mut containers = Vec::new();
    let mut in_k8s = false;
    let mut k8s_lines = Vec::new();

    for line in raw.lines() {
        let t = line.trim();
        if t == "DOCKER=1" {
            docker_available = true;
            continue;
        }
        if t == "DOCKER=0" {
            continue;
        }
        if t == "K8S_BEGIN" {
            in_k8s = true;
            continue;
        }
        if t == "K8S_END" {
            in_k8s = false;
            continue;
        }
        if in_k8s {
            if !t.is_empty() {
                k8s_lines.push(t.to_string());
            }
            continue;
        }
        let parts: Vec<&str> = t.split('|').collect();
        if parts.len() >= 4 {
            containers.push(ContainerSummary {
                id: parts[0].to_string(),
                name: parts[1].to_string(),
                image: parts[2].to_string(),
                status: parts[3].to_string(),
                ports: parts.get(4).copied().unwrap_or("").to_string(),
            });
        }
    }

    DeploymentProbeResult {
        docker_available,
        kubectl_available: !k8s_lines.is_empty(),
        containers,
        raw_k8s_pods: k8s_lines.join("\n"),
    }
}

pub async fn probe_containers_and_deploy(
    exec: &dyn RemoteCommandExecutor,
    host_id: &str,
) -> Result<DeploymentProbeResult, OpsToolError> {
    let out = exec
        .exec_bounded(host_id, CONTAINER_PROBE_CMD, 20, 64 * 1024)
        .await?;
    Ok(parse_container_probe(&out.stdout))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_docker_and_k8s_probe() {
        let sample = "DOCKER=1\nabc123|api|nginx:1.27|Up 3 hours|0.0.0.0:80->80/tcp\nK8S_BEGIN\ndefault web-0 1/1 Running 0 2h\nK8S_END\n";
        let res = parse_container_probe(sample);
        assert!(res.docker_available);
        assert!(res.kubectl_available);
        assert_eq!(res.containers.len(), 1);
        assert_eq!(res.containers[0].name, "api");
    }
}
