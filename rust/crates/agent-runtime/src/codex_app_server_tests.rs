    use super::*;

    #[test]
    fn translates_codex_app_server_streaming_notifications_without_duplicating_completed_message() {
        let mut st = CodexTurnTrackState::default();

        let ev1 = translate_codex_app_server_notification(
            "thread/started",
            &json!({ "thread": { "id": "th_01" } }),
            &mut st,
        );
        assert!(ev1.is_empty());
        assert_eq!(st.external_session_id.as_deref(), Some("th_01"));

        let ev_think = translate_codex_app_server_notification(
            "item/reasoning/summaryTextDelta",
            &json!({ "threadId": "th_01", "turnId": "tu_1", "itemId": "rs_1", "delta": "Checking cwd...", "summaryIndex": 0 }),
            &mut st,
        );
        assert_eq!(
            ev_think,
            vec![CliStreamEvent::Thinking {
                delta: "Checking cwd...".into()
            }]
        );

        let ev_tool_start = translate_codex_app_server_notification(
            "item/started",
            &json!({ "threadId": "th_01", "turnId": "tu_1", "item": { "id": "cmd_1", "type": "commandExecution", "command": "ls -la" } }),
            &mut st,
        );
        assert!(matches!(
            ev_tool_start.first(),
            Some(CliStreamEvent::ToolCall { tool_name, .. }) if tool_name == "ls -la"
        ));

        let ev_tool_end = translate_codex_app_server_notification(
            "item/completed",
            &json!({ "threadId": "th_01", "turnId": "tu_1", "item": { "id": "cmd_1", "type": "commandExecution", "command": "ls -la", "exitCode": 0, "aggregatedOutput": "ok" } }),
            &mut st,
        );
        assert!(matches!(
            ev_tool_end.first(),
            Some(CliStreamEvent::ToolResult { is_error: false, .. })
        ));

        let d1 = translate_codex_app_server_notification(
            "item/agentMessage/delta",
            &json!({ "threadId": "th_01", "turnId": "tu_1", "itemId": "msg_1", "delta": "Hello " }),
            &mut st,
        );
        let d2 = translate_codex_app_server_notification(
            "item/agentMessage/delta",
            &json!({ "threadId": "th_01", "turnId": "tu_1", "itemId": "msg_1", "delta": "world" }),
            &mut st,
        );
        assert_eq!(
            d1,
            vec![CliStreamEvent::Delta {
                delta: "Hello ".into()
            }]
        );
        assert_eq!(
            d2,
            vec![CliStreamEvent::Delta {
                delta: "world".into()
            }]
        );

        // Trailing item/completed for msg_1 must NOT duplicate "Hello world"
        let dup = translate_codex_app_server_notification(
            "item/completed",
            &json!({ "threadId": "th_01", "turnId": "tu_1", "item": { "id": "msg_1", "type": "agentMessage", "text": "Hello world" } }),
            &mut st,
        );
        assert!(dup.is_empty());

        // Non-streamed item msg_2 SHOULD still emit its completed text as fallback
        let fallback = translate_codex_app_server_notification(
            "item/completed",
            &json!({ "threadId": "th_01", "turnId": "tu_1", "item": { "id": "msg_2", "type": "agentMessage", "text": "Fallback" } }),
            &mut st,
        );
        assert_eq!(
            fallback,
            vec![CliStreamEvent::Delta {
                delta: "Fallback".into()
            }]
        );

        translate_codex_app_server_notification(
            "thread/tokenUsage/updated",
            &json!({ "threadId": "th_01", "turnId": "tu_1", "tokenUsage": { "last": { "inputTokens": 120, "outputTokens": 45 }, "total": { "inputTokens": 240, "outputTokens": 90 } } }),
            &mut st,
        );
        assert_eq!(st.input_tokens, 120);
        assert_eq!(st.output_tokens, 45);

        translate_codex_app_server_notification(
            "turn/completed",
            &json!({ "threadId": "th_01", "turn": { "id": "tu_1", "status": "completed" } }),
            &mut st,
        );
        assert!(st.turn_completed);
        assert!(st.turn_error.is_none());
    }

    #[test]
    fn tracks_delivered_developer_instructions_per_thread() {
        let pool = CodexAppServerPool::new();
        assert!(pool.should_send_instructions("th_a", "Role v1"));
        pool.record_delivered_instructions("th_a", "Role v1");
        assert!(!pool.should_send_instructions("th_a", "Role v1"));
        assert!(pool.should_send_instructions("th_a", "Role v2"));
        assert!(pool.should_send_instructions("th_b", "Role v1"));
        pool.record_delivered_instructions("th_a", "Role v2");
        assert!(!pool.should_send_instructions("th_a", "Role v2"));
    }

    #[test]
    fn builds_mcp_elicitation_accept_and_decline_replies() {
        let accept = build_server_request_reply(
            &json!(42),
            "mcpServer/elicitation/request",
            &json!({ "serverName": "mateone", "mode": "form", "message": "Allow ssh_hosts_list?" }),
            "accept",
        );
        assert_eq!(accept["id"], 42);
        assert_eq!(accept["result"]["action"], "accept");
        assert_eq!(accept["result"]["content"], json!({}));

        let decline = build_server_request_reply(
            &json!(43),
            "mcpServer/elicitation/request",
            &json!({ "serverName": "other", "mode": "form", "message": "Allow?" }),
            "decline",
        );
        assert_eq!(decline["result"]["action"], "decline");
        assert!(decline["result"]["content"].is_null());
    }

    #[test]
    fn ignores_null_aggregated_output_on_completed_command() {
        let mut st = CodexTurnTrackState::default();
        let ok_evs = translate_codex_app_server_notification(
            "item/completed",
            &json!({
                "item": {
                    "id": "cmd_null_ok",
                    "type": "commandExecution",
                    "command": "cat > /tmp/build.mjs",
                    "status": "completed",
                    "exitCode": 0,
                    "aggregatedOutput": null
                }
            }),
            &mut st,
        );
        assert!(matches!(
            ok_evs.first(),
            Some(CliStreamEvent::ToolResult { is_error: false, output_preview, .. })
            if output_preview.is_empty()
        ));

        let err_evs = translate_codex_app_server_notification(
            "item/completed",
            &json!({
                "item": {
                    "id": "cmd_null_err",
                    "type": "commandExecution",
                    "command": "sed -i '' foo",
                    "status": "failed",
                    "exitCode": 1,
                    "aggregatedOutput": null
                }
            }),
            &mut st,
        );
        assert!(matches!(
            err_evs.first(),
            Some(CliStreamEvent::ToolResult { is_error: true, output_preview, .. })
            if output_preview == "exit code 1"
        ));
    }

    #[test]
    fn builds_sandbox_policy_for_permission_modes() {
        assert_eq!(
            sandbox_policy_for_permission("bypassPermissions", "/tmp/work"),
            json!({ "type": "dangerFullAccess" })
        );
        assert_eq!(
            sandbox_policy_for_permission("plan", "/tmp/work"),
            json!({ "type": "readOnly" })
        );
        assert_eq!(
            sandbox_policy_for_permission("default", "/tmp/work"),
            json!({
                "type": "workspaceWrite",
                "writableRoots": ["/tmp/work"],
                "networkAccess": true
            })
        );
    }

    #[test]
    fn translates_live_command_output_deltas_and_mcp_progress() {
        let mut st = CodexTurnTrackState::default();
        let cmd_evs = translate_codex_app_server_notification(
            "item/commandExecution/outputDelta",
            &json!({ "itemId": "cmd_42", "delta": "Compiling crate...\n" }),
            &mut st,
        );
        assert_eq!(
            cmd_evs,
            vec![CliStreamEvent::ToolOutputDelta {
                tool_call_id: "cmd_42".into(),
                delta: "Compiling crate...\n".into(),
            }]
        );

        let mcp_evs = translate_codex_app_server_notification(
            "item/mcpToolCall/progress",
            &json!({ "itemId": "mcp_1", "message": "Scanning 120 rows..." }),
            &mut st,
        );
        assert_eq!(
            mcp_evs,
            vec![CliStreamEvent::ToolOutputDelta {
                tool_call_id: "mcp_1".into(),
                delta: "Scanning 120 rows...\n".into(),
            }]
        );
    }

    #[test]
    fn translates_retrying_error_and_mcp_startup_and_model_reroute_into_status_events() {
        let mut st = CodexTurnTrackState::default();
        let retry_evs = translate_codex_app_server_notification(
            "error",
            &json!({ "willRetry": true, "error": { "message": "429 rate limit" } }),
            &mut st,
        );
        assert!(matches!(
            retry_evs.first(),
            Some(CliStreamEvent::Status { stage, detail: Some(d), .. })
            if stage == "retrying" && d == "429 rate limit"
        ));
        assert!(st.turn_error.is_none());

        let mcp_evs = translate_codex_app_server_notification(
            "mcpServer/startupStatus/updated",
            &json!({ "name": "mateone", "status": "starting" }),
            &mut st,
        );
        assert!(matches!(
            mcp_evs.first(),
            Some(CliStreamEvent::Status { stage, message, .. })
            if stage == "mcp_starting" && message.contains("mateone")
        ));

        let reroute_evs = translate_codex_app_server_notification(
            "model/rerouted",
            &json!({ "fromModel": "gpt-a", "toModel": "gpt-b", "reason": "highRisk" }),
            &mut st,
        );
        assert_eq!(st.resolved_model.as_deref(), Some("gpt-b"));
        assert!(matches!(
            reroute_evs.first(),
            Some(CliStreamEvent::Status { stage, message, .. })
            if stage == "rerouted" && message.contains("gpt-b")
        ));
    }
