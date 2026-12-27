use std::collections::HashSet;
use std::time::Duration;

use crate::error::SshError;
use crate::model::SshHostAsset;

/// Follows `jump_host_id` links strictly from `target_id` to the outermost bastion.
/// Fails closed on cycles or missing jump targets so operators never silently bypass
/// a configured bastion host.
///
/// Returned order is **dial order**: `[bastion, ..., intermediate, target]`.
pub fn resolve_dial_order(
    hosts: &[SshHostAsset],
    target_id: &str,
) -> Result<Vec<SshHostAsset>, SshError> {
    let mut chain_rev = Vec::new();
    let mut visited = HashSet::new();
    let mut cursor = target_id.trim().to_string();

    loop {
        if !visited.insert(cursor.clone()) {
            return Err(SshError::JumpCycle(cursor));
        }
        let host = hosts
            .iter()
            .find(|h| h.id == cursor)
            .cloned()
            .ok_or_else(|| {
                if chain_rev.is_empty() {
                    SshError::HostNotFound(cursor.clone())
                } else {
                    SshError::JumpHostMissing(cursor.clone())
                }
            })?;

        let next_jump = host
            .jump_host_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        chain_rev.push(host);
        match next_jump {
            Some(next_id) => cursor = next_id,
            None => break,
        }
    }

    chain_rev.reverse();
    Ok(chain_rev)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReconnectPolicy {
    pub max_attempts: u32,
    pub base_delay_ms: u64,
    pub max_delay_ms: u64,
}

impl Default for ReconnectPolicy {
    fn default() -> Self {
        Self {
            max_attempts: 4,
            base_delay_ms: 500,
            max_delay_ms: 15_000,
        }
    }
}

impl ReconnectPolicy {
    pub fn delay_for_attempt(&self, attempt: u32) -> Duration {
        let exp = attempt.saturating_sub(1).min(10);
        let mult = 1u64.checked_shl(exp).unwrap_or(u64::MAX);
        let ms = self
            .base_delay_ms
            .saturating_mul(mult)
            .min(self.max_delay_ms);
        Duration::from_millis(ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{AuthMethod, HostConnectionStatus};
    use std::collections::BTreeMap;

    fn mk_host(id: &str, jump: Option<&str>) -> SshHostAsset {
        SshHostAsset {
            id: id.into(),
            name: id.into(),
            group: "Default".into(),
            tags: Vec::new(),
            hostname: format!("{id}.internal"),
            port: 22,
            username: "ops".into(),
            auth_method: AuthMethod::Agent,
            identity_file: None,
            has_password_secret: false,
            has_private_key_secret: false,
            has_passphrase_secret: false,
            jump_host_id: jump.map(ToString::to_string),
            port_forwards: Vec::new(),
            keepalive_secs: 30,
            connect_timeout_secs: 15,
            strict_host_key: true,
            env_vars: BTreeMap::new(),
            auto_connect: false,
            source: "manual".into(),
            notes: String::new(),
            status: HostConnectionStatus::Disconnected,
            last_error: None,
            last_connected_ms: None,
            created_at_ms: 0,
            updated_at_ms: 0,
        }
    }

    #[test]
    fn resolves_three_hop_jump_chain_in_dial_order() {
        let hosts = vec![
            mk_host("bastion", None),
            mk_host("mid", Some("bastion")),
            mk_host("target", Some("mid")),
        ];
        let order = resolve_dial_order(&hosts, "target").unwrap();
        let ids: Vec<&str> = order.iter().map(|h| h.id.as_str()).collect();
        assert_eq!(ids, vec!["bastion", "mid", "target"]);
    }

    #[test]
    fn fails_closed_on_missing_or_cyclic_jump_host() {
        let cyclic = vec![mk_host("a", Some("b")), mk_host("b", Some("a"))];
        assert!(matches!(resolve_dial_order(&cyclic, "a"), Err(SshError::JumpCycle(_))));

        let missing = vec![mk_host("app", Some("deleted_bastion"))];
        assert!(matches!(
            resolve_dial_order(&missing, "app"),
            Err(SshError::JumpHostMissing(_))
        ));
    }

    #[test]
    fn computes_bounded_exponential_backoff() {
        let policy = ReconnectPolicy {
            max_attempts: 5,
            base_delay_ms: 500,
            max_delay_ms: 4_000,
        };
        assert_eq!(policy.delay_for_attempt(1), Duration::from_millis(500));
        assert_eq!(policy.delay_for_attempt(2), Duration::from_millis(1_000));
        assert_eq!(policy.delay_for_attempt(3), Duration::from_millis(2_000));
        assert_eq!(policy.delay_for_attempt(4), Duration::from_millis(4_000));
        assert_eq!(policy.delay_for_attempt(20), Duration::from_millis(4_000));
    }
}
