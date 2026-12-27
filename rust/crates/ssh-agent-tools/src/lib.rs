#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

pub mod adversarial_review;
pub mod batch;
pub mod containers;
pub mod executor;
pub mod guard;
pub mod logs;
pub mod metrics;
pub mod services;

pub use adversarial_review::{
    build_unified_diff, compute_command_hash, AdversarialCritique, AdversarialReviewEngine,
    ProposalRequest, ReviewDecision, ReviewProposal, ReviewStatus,
};

pub use batch::{BatchHostResult, BatchOpsRunner};
pub use containers::{
    parse_container_probe, probe_containers_and_deploy, ContainerSummary, DeploymentProbeResult,
};
pub use executor::{
    truncate_head_tail, ExecOutput, MockCommandExecutor, OpsToolError, PoolCommandExecutor,
    RemoteCommandExecutor, DEFAULT_EXEC_TIMEOUT_SECS, DEFAULT_MAX_OUTPUT_BYTES,
};
pub use guard::{CommandRiskGuard, DryRunImpact, GuardReport, RiskLevel, RiskRuleHit};
pub use logs::{build_tail_logs_command, tail_remote_logs, LogSourceKind, TailLogsRequest};
pub use metrics::{collect_host_metrics, parse_host_metrics, DiskMountMetric, HostMetrics};
pub use services::{build_service_command, manage_remote_service, validate_service_name, ServiceAction};
