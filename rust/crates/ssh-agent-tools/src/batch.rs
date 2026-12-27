use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;

use crate::executor::{ExecOutput, OpsToolError, RemoteCommandExecutor};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchHostResult {
    pub host_id: String,
    pub ok: bool,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub truncated: bool,
    pub duration_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub struct BatchOpsRunner {
    executor: Arc<dyn RemoteCommandExecutor>,
    max_concurrency: usize,
}

impl BatchOpsRunner {
    pub fn new(executor: Arc<dyn RemoteCommandExecutor>, max_concurrency: usize) -> Self {
        Self {
            executor,
            max_concurrency: max_concurrency.clamp(1, 32),
        }
    }

    pub async fn run_command(
        &self,
        host_ids: &[String],
        command: &str,
        timeout_secs: u64,
        max_output_bytes: usize,
    ) -> Vec<BatchHostResult> {
        let sem = Arc::new(Semaphore::new(self.max_concurrency));
        let mut handles = Vec::with_capacity(host_ids.len());

        for host_id in host_ids {
            let permit_sem = Arc::clone(&sem);
            let exec = Arc::clone(&self.executor);
            let hid = host_id.clone();
            let cmd = command.to_string();
            handles.push(tokio::spawn(async move {
                let _permit = match permit_sem.acquire_owned().await {
                    Ok(p) => p,
                    Err(_) => {
                        return BatchHostResult {
                            host_id: hid,
                            ok: false,
                            exit_code: -1,
                            stdout: String::new(),
                            stderr: String::new(),
                            truncated: false,
                            duration_ms: 0,
                            error: Some("concurrency semaphore closed".to_string()),
                        };
                    }
                };
                match exec.exec_bounded(&hid, &cmd, timeout_secs, max_output_bytes).await {
                    Ok(ExecOutput {
                        exit_code,
                        stdout,
                        stderr,
                        truncated,
                        duration_ms,
                        ..
                    }) => BatchHostResult {
                        host_id: hid,
                        ok: exit_code == 0,
                        exit_code,
                        stdout,
                        stderr,
                        truncated,
                        duration_ms,
                        error: None,
                    },
                    Err(err) => err_to_batch_result(hid, err),
                }
            }));
        }

        let mut results = Vec::with_capacity(handles.len());
        for handle in handles {
            if let Ok(item) = handle.await {
                results.push(item);
            }
        }
        results
    }
}

fn err_to_batch_result(host_id: String, err: OpsToolError) -> BatchHostResult {
    BatchHostResult {
        host_id,
        ok: false,
        exit_code: -1,
        stdout: String::new(),
        stderr: String::new(),
        truncated: false,
        duration_ms: 0,
        error: Some(err.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::executor::MockCommandExecutor;

    #[tokio::test]
    async fn executes_concurrently_across_multiple_hosts() {
        let mock = Arc::new(MockCommandExecutor::new("ok-host"));
        mock.insert_response(
            "h2",
            ExecOutput {
                exit_code: 2,
                stdout: String::new(),
                stderr: "boom".into(),
                truncated: false,
                total_bytes: 4,
                duration_ms: 5,
            },
        );
        let runner = BatchOpsRunner::new(mock, 4);
        let results = runner
            .run_command(&["h1".into(), "h2".into(), "h3".into()], "uptime", 10, 4096)
            .await;
        assert_eq!(results.len(), 3);
        assert!(results[0].ok);
        assert!(!results[1].ok);
        assert_eq!(results[1].exit_code, 2);
        assert!(results[2].ok);
    }
}
