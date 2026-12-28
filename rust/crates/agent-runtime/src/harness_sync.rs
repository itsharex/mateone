use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::{extract::State, response::IntoResponse, routing::get, Json, Router};
use chrono::Utc;
use mateone_collections::RwLock;
use serde::{Deserialize, Serialize};

use crate::local_store::{LocalWorkspaceStore, UpsertLocalSkillReq};
use crate::policy::{SandboxPolicyEngine, ToolPolicyRule};
use crate::server::RuntimeAppState;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudToolPolicySpec {
    #[serde(default)]
    pub workspace_allowlist: Vec<String>,
    #[serde(default)]
    pub path_denylist: Vec<String>,
    #[serde(default)]
    pub command_denylist: Vec<String>,
    #[serde(default)]
    pub egress_domain_allowlist: Vec<String>,
    #[serde(default)]
    pub require_approval_tools: Vec<String>,
}

impl CloudToolPolicySpec {
    pub fn to_tool_policy_rule(&self) -> ToolPolicyRule {
        ToolPolicyRule {
            workspace_allowlist: self.workspace_allowlist.clone(),
            path_denylist: self.path_denylist.clone(),
            command_denylist: self.command_denylist.clone(),
            egress_domain_allowlist: self.egress_domain_allowlist.clone(),
            require_approval_tools: self.require_approval_tools.clone(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSystemRuleSpec {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub mandatory: bool,
    #[serde(default)]
    pub applies_to_harnesses: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudDeliveredSkill {
    pub slug: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub content_markdown: String,
    #[serde(default)]
    pub mandatory: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudManagedMcpServerSpec {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub transport: String,
    #[serde(default)]
    pub endpoint_or_command: String,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub allowed_harnesses: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyHarnessBundleRequest {
    #[serde(default)]
    pub tenant_id: Option<String>,
    #[serde(default)]
    pub effective_role: Option<String>,
    #[serde(default)]
    pub requested_harness: Option<String>,
    #[serde(default)]
    pub source_bundle_id: Option<String>,
    #[serde(default)]
    pub bundle_name: Option<String>,
    #[serde(default)]
    pub bundle_version: i32,
    #[serde(default)]
    pub effective_version: Option<String>,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub default_harness: Option<String>,
    #[serde(default)]
    pub allowed_harnesses: Vec<String>,
    #[serde(default)]
    pub blocked_harnesses: Vec<String>,
    #[serde(default)]
    pub default_model_by_harness: BTreeMap<String, String>,
    #[serde(default)]
    pub tool_policy: Option<CloudToolPolicySpec>,
    #[serde(default)]
    pub system_rules: Vec<CloudSystemRuleSpec>,
    #[serde(default)]
    pub skills: Vec<CloudDeliveredSkill>,
    #[serde(default)]
    pub managed_mcp_servers: Vec<CloudManagedMcpServerSpec>,
    #[serde(default)]
    pub max_steps_per_turn: Option<i32>,
    #[serde(default)]
    pub turn_timeout_seconds: Option<i32>,
    #[serde(default)]
    pub approval_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppliedHarnessBundleState {
    pub tenant_id: Option<String>,
    pub effective_role: Option<String>,
    pub source_bundle_id: Option<String>,
    pub bundle_name: Option<String>,
    pub bundle_version: i32,
    pub effective_version: Option<String>,
    pub etag: Option<String>,
    pub default_harness: Option<String>,
    pub allowed_harnesses: Vec<String>,
    pub blocked_harnesses: Vec<String>,
    pub default_model_by_harness: BTreeMap<String, String>,
    pub tool_policy: Option<CloudToolPolicySpec>,
    pub system_rules: Vec<CloudSystemRuleSpec>,
    pub skills: Vec<CloudDeliveredSkill>,
    pub managed_mcp_servers: Vec<CloudManagedMcpServerSpec>,
    pub max_steps_per_turn: Option<i32>,
    pub turn_timeout_seconds: Option<i32>,
    pub approval_mode: Option<String>,
    pub applied_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyHarnessBundleResponse {
    pub applied: bool,
    pub effective_version: Option<String>,
    pub etag: Option<String>,
    pub policy_updated: bool,
    pub synced_skills_count: usize,
    pub managed_mcp_count: usize,
    pub applied_at_ms: i64,
}

pub struct HarnessCapabilityStore {
    path: PathBuf,
    state: RwLock<Option<AppliedHarnessBundleState>>,
}

impl HarnessCapabilityStore {
    pub fn open_beside(db_path: &Path) -> Self {
        let path = db_path.with_file_name("harness-bundle.json");
        Self::open_at(path)
    }

    pub fn open_at(path: PathBuf) -> Self {
        let loaded = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<AppliedHarnessBundleState>(&raw).ok());
        Self {
            path,
            state: RwLock::new(loaded),
        }
    }

    pub fn current(&self) -> Option<AppliedHarnessBundleState> {
        self.state.read().clone()
    }

    pub fn apply(
        &self,
        req: ApplyHarnessBundleRequest,
        policy_engine: &RwLock<SandboxPolicyEngine>,
        local_store: &LocalWorkspaceStore,
    ) -> ApplyHarnessBundleResponse {
        let mut policy_updated = false;
        if let Some(ref tp) = req.tool_policy {
            policy_engine.write().rule = tp.to_tool_policy_rule();
            policy_updated = true;
        }

        let mut synced_skills_count = 0usize;
        for skill in &req.skills {
            let slug = skill.slug.trim();
            if slug.is_empty() {
                continue;
            }
            if local_store.get_skill_by_slug(slug).is_none() {
                let name = if skill.name.trim().is_empty() {
                    slug.to_string()
                } else {
                    skill.name.trim().to_string()
                };
                let summary = if skill.summary.trim().is_empty() {
                    name.clone()
                } else {
                    skill.summary.trim().to_string()
                };
                let markdown = if skill.content_markdown.trim().is_empty() {
                    format!("# {name}\n")
                } else {
                    skill.content_markdown.clone()
                };
                if local_store
                    .publish_skill(UpsertLocalSkillReq {
                        slug: slug.to_string(),
                        name,
                        summary: Some(summary),
                        content_markdown: Some(markdown),
                        tags_json: Some("[\"cloud-synced\"]".to_string()),
                        author: Some("control-plane".to_string()),
                    })
                    .is_ok()
                {
                    synced_skills_count += 1;
                }
            }
        }

        let applied_at_ms = Utc::now().timestamp_millis();
        let managed_mcp_count = req.managed_mcp_servers.len();
        let next_state = AppliedHarnessBundleState {
            tenant_id: req.tenant_id,
            effective_role: req.effective_role,
            source_bundle_id: req.source_bundle_id,
            bundle_name: req.bundle_name,
            bundle_version: req.bundle_version,
            effective_version: req.effective_version.clone(),
            etag: req.etag.clone(),
            default_harness: req.default_harness,
            allowed_harnesses: req.allowed_harnesses,
            blocked_harnesses: req.blocked_harnesses,
            default_model_by_harness: req.default_model_by_harness,
            tool_policy: req.tool_policy,
            system_rules: req.system_rules,
            skills: req.skills,
            managed_mcp_servers: req.managed_mcp_servers,
            max_steps_per_turn: req.max_steps_per_turn,
            turn_timeout_seconds: req.turn_timeout_seconds,
            approval_mode: req.approval_mode,
            applied_at_ms,
        };

        *self.state.write() = Some(next_state.clone());
        self.persist_atomic(&next_state);

        ApplyHarnessBundleResponse {
            applied: true,
            effective_version: req.effective_version,
            etag: req.etag,
            policy_updated,
            synced_skills_count,
            managed_mcp_count,
            applied_at_ms,
        }
    }

    fn persist_atomic(&self, state: &AppliedHarnessBundleState) {
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let Ok(json) = serde_json::to_string_pretty(state) else {
            return;
        };
        let tmp_path = self.path.with_extension("json.tmp");
        if std::fs::write(&tmp_path, json).is_ok() {
            let _ = std::fs::rename(&tmp_path, &self.path);
        }
    }
}

pub fn harness_sync_routes() -> Router<RuntimeAppState> {
    Router::new()
        .route(
            "/v1/harness/capabilities/state",
            get(get_harness_capabilities_state),
        )
        .route(
            "/v1/harness/capabilities/apply",
            axum::routing::post(apply_harness_capabilities),
        )
}

async fn get_harness_capabilities_state(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    match state.harness_capabilities.current() {
        Some(bundle) => Json(serde_json::json!({ "synced": true, "bundle": bundle })),
        None => Json(serde_json::json!({ "synced": false, "bundle": null })),
    }
}

async fn apply_harness_capabilities(
    State(state): State<RuntimeAppState>,
    Json(req): Json<ApplyHarnessBundleRequest>,
) -> impl IntoResponse {
    let resp = state
        .harness_capabilities
        .apply(req, &state.policy, &state.local_store);
    Json(resp)
}

pub fn init_store_and_policy(
    db_path: &Path,
) -> (Arc<HarnessCapabilityStore>, SandboxPolicyEngine) {
    let store = Arc::new(HarnessCapabilityStore::open_beside(db_path));
    let mut engine = SandboxPolicyEngine::default();
    if let Some(bundle) = store.current() {
        if let Some(tp) = bundle.tool_policy {
            engine.rule = tp.to_tool_policy_rule();
        }
    }
    (store, engine)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Method, Request, StatusCode};
    use tower::ServiceExt;

    use crate::server::build_router;

    #[tokio::test]
    async fn apply_updates_policy_persists_state_and_hydrates_skills_idempotently() {
        let dir = std::env::temp_dir().join(format!(
            "mateone-harness-sync-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("store.db");
        let store = Arc::new(LocalWorkspaceStore::open_at(db_path.clone()));
        let app = build_router(RuntimeAppState::with_local_store(store.clone()));

        let payload = serde_json::json!({
            "tenantId": "t1",
            "effectiveRole": "MEMBER",
            "bundleName": "Corp Baseline",
            "bundleVersion": 2,
            "effectiveVersion": "hb-v2-abcd1234",
            "etag": "\"abcd1234\"",
            "allowedHarnesses": ["claude-code", "codex"],
            "blockedHarnesses": ["aider"],
            "toolPolicy": {
                "workspaceAllowlist": ["/safe"],
                "pathDenylist": [".env", "corp-secrets"],
                "commandDenylist": ["dropdb prod"],
                "egressDomainAllowlist": ["api.anthropic.com"],
                "requireApprovalTools": ["git_push"]
            },
            "skills": [
                {
                    "slug": "cloud-sec-baseline",
                    "name": "Cloud Security Baseline",
                    "summary": "Pushed from Java control plane",
                    "contentMarkdown": "# Cloud Sec\nNever leak keys.",
                    "mandatory": true
                }
            ],
            "managedMcpServers": [
                {
                    "id": "m1",
                    "name": "Corp GitHub MCP",
                    "transport": "stdio",
                    "endpointOrCommand": "npx mcp-github",
                    "required": true,
                    "allowedHarnesses": ["claude-code"]
                }
            ],
            "approvalMode": "strict"
        });

        // 1. Apply bundle
        let apply_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/harness/capabilities/apply")
                    .header("content-type", "application/json")
                    .body(Body::from(payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(apply_resp.status(), StatusCode::OK);
        let apply_bytes = axum::body::to_bytes(apply_resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let apply_json: serde_json::Value = serde_json::from_slice(&apply_bytes).unwrap();
        assert_eq!(apply_json["applied"], true);
        assert_eq!(apply_json["policyUpdated"], true);
        assert_eq!(apply_json["syncedSkillsCount"], 1);
        assert_eq!(apply_json["managedMcpCount"], 1);

        // 2. Policy engine live-updated to block "dropdb prod"
        let eval_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/policy/evaluate")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::json!({
                            "tool_name": "shell_exec",
                            "command": "dropdb prod"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(eval_resp.status(), StatusCode::OK);
        let eval_bytes = axum::body::to_bytes(eval_resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let eval_json: serde_json::Value = serde_json::from_slice(&eval_bytes).unwrap();
        assert_eq!(eval_json["allowed"], false);

        // 3. Re-applying is idempotent for skills (syncedSkillsCount == 0)
        let reapply_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/harness/capabilities/apply")
                    .header("content-type", "application/json")
                    .body(Body::from(payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let reapply_bytes = axum::body::to_bytes(reapply_resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let reapply_json: serde_json::Value = serde_json::from_slice(&reapply_bytes).unwrap();
        assert_eq!(reapply_json["syncedSkillsCount"], 0);

        // 4. State endpoint returns persisted snapshot
        let state_resp = app
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/v1/harness/capabilities/state")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let state_bytes = axum::body::to_bytes(state_resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let state_json: serde_json::Value = serde_json::from_slice(&state_bytes).unwrap();
        assert_eq!(state_json["synced"], true);
        assert_eq!(state_json["bundle"]["effectiveVersion"], "hb-v2-abcd1234");

        // 5. Re-opening from disk preserves bundle and initializes SandboxPolicyEngine
        let (reloaded_store, reloaded_policy) = init_store_and_policy(&db_path);
        assert_eq!(
            reloaded_store
                .current()
                .and_then(|b| b.effective_version),
            Some("hb-v2-abcd1234".to_string())
        );
        assert!(!reloaded_policy.evaluate_command("dropdb prod").allowed);

        // 6. Live files/read blocks denylisted .env
        let app2 = build_router(RuntimeAppState::with_local_store(store.clone()));
        let _ = app2
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/harness/capabilities/apply")
                    .header("content-type", "application/json")
                    .body(Body::from(payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();

        let read_env = app2
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/files/read")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::json!({
                            "root": "/safe",
                            "path": ".env"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(read_env.status(), StatusCode::FORBIDDEN);

        // 7. Live workspace/exec blocks bundle-denied command
        let exec_denied = app2
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/workspace/exec")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::json!({
                            "root": "/safe",
                            "command": "dropdb prod"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(exec_denied.status(), StatusCode::OK);
        let exec_json: serde_json::Value = serde_json::from_slice(
            &axum::body::to_bytes(exec_denied.into_body(), usize::MAX)
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(exec_json["blocked"], true);
        assert_eq!(exec_json["exitCode"], 126);

        // 8. Live cli/turns/stream blocks blocked harness `aider`
        let cli_blocked = app2
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/cli/turns/stream")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::json!({
                            "harnessKind": "aider",
                            "cwd": "/safe",
                            "prompt": "hi"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(cli_blocked.status(), StatusCode::FORBIDDEN);

        // 9. Unit test helper: clamps bypassPermissions in strict mode & injects mandatory rules
        let mut req = crate::cli_adapter::CliTurnStreamRequest {
            harness_kind: "codex".to_string(),
            cwd: "/safe".to_string(),
            prompt: "hello".to_string(),
            session_id: None,
            interactive_permissions: None,
            model: None,
            permission_mode: Some("bypassPermissions".to_string()),
            resume_session_id: None,
            credential_mode: crate::cli_adapter::CliCredentialMode::Native,
            base_url: None,
            api_key: None,
            binary_path: None,
            reasoning_effort: None,
            system_prompt: Some("Base prompt".to_string()),
            images: Vec::new(),
        };
        let mut bundle_state = reloaded_store.current().unwrap();
        bundle_state.system_rules.push(CloudSystemRuleSpec {
            id: "sr1".to_string(),
            title: "No Secrets".to_string(),
            content: "Never print credentials.".to_string(),
            mandatory: true,
            applies_to_harnesses: Vec::new(),
        });
        assert!(crate::server::apply_harness_bundle_to_cli_request(&bundle_state, &mut req).is_ok());
        assert_eq!(req.permission_mode.as_deref(), Some("default"));

        req.permission_mode = Some("auto".to_string());
        assert!(crate::server::apply_harness_bundle_to_cli_request(&bundle_state, &mut req).is_ok());
        assert_eq!(req.permission_mode.as_deref(), Some("default"));

        req.permission_mode = Some("acceptEdits".to_string());
        assert!(crate::server::apply_harness_bundle_to_cli_request(&bundle_state, &mut req).is_ok());
        assert_eq!(req.permission_mode.as_deref(), Some("default"));

        req.permission_mode = Some("plan".to_string());
        assert!(crate::server::apply_harness_bundle_to_cli_request(&bundle_state, &mut req).is_ok());
        assert_eq!(req.permission_mode.as_deref(), Some("plan"));
        assert!(req
            .system_prompt
            .as_deref()
            .unwrap()
            .contains("[Enterprise Mandatory Rules]"));
        assert!(req
            .system_prompt
            .as_deref()
            .unwrap()
            .contains("No Secrets: Never print credentials."));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
