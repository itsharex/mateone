# No Heavy API Client or Online Converters: Contract Assertions and the ⌘K Offline DevToolkit

Debugging an authenticated endpoint often means launching a heavy API client, pasting a live JWT into a random web decoder, and checking a stuck port in a separate terminal. MateOne pairs a pure-Rust HTTP runner with a local-only `⌘K` Offline DevToolkit so headers stay redacted on disk and tokens never leave your machine.

![MateOne API & QA Studio showing environment variables, cURL/OpenAPI import, and contract assertions.](../../../public/tutorials/v032/mateone-v032-api-studio.png)

## Scenario: Tracing an Intermittent Refresh-Token 401

The frontend reports occasional `401` errors on `/auth/refresh`. You need to replay a multiline cURL request, verify latency and JSON fields, decode the JWT `exp` claim, and confirm when the scheduled token-cleanup Cron actually fires.

## Import cURL or OpenAPI and Lock In Assertions

1. Open **More → API & QA Studio** and click **Import cURL** (multiline supported) or **Import OpenAPI** 3.x to build reusable collections.
2. Store base URLs and tokens inside variables such as `{{BASE_URL}}` so switching environments never edits request bodies.
3. Add `status_equals`, `max_latency_ms`, `body_contains`, and `json_path_equals` assertions. History automatically redacts sensitive headers with `0600` local permissions and caps responses at 2 MiB.

## Press ⌘K for Six Offline Utilities (and Embedded Fullscreen)

With zero permanent sidebar clutter, press `⌘K` anywhere to open the **Offline DevToolkit**:

- **JWT Decoder (`⌘1`)**: Inspect headers, claims, and expiry timestamps locally with zero network requests.
- **Cron Preview (`⌘2`)**: Test expressions like `*/15 9-18 * * 1-5` and copy upcoming run timestamps immediately.
- **JSON Diff, Regex, Codec/Timestamp, and Local Ports (`⌘3–6`)**: Scan listening ports and release conflicts with two-step confirmation (PID ≤ 1, self, and core MateOne ports are guarded). Double-click the header to embed fullscreen right inside the workbench; navigating away auto-minimizes to a dock pill.

![MateOne Offline DevToolkit embedded fullscreen inside the right workbench while keeping the sidebar visible.](../../../public/tutorials/v032/mateone-v032-dev-toolkit.png)

## Hand Failing Requests Straight to Your Coding CLI

- When an assertion fails, send the redacted request and response straight into chat so a local CLI (see [Local tools](../models/supported-clis.md)) can inspect the handler.
- Click **Generate Edge-Case Tests** to create missing-param, auth, and malformed-input checks; see [API & DevToolkit](../workspace/workbench-tools.md) for all endpoints.

## Practical Checklist

- Never paste live production JWTs into public decoder websites when `⌘1` runs locally in milliseconds.
- Save smoke-test requests in a collection and run them before merging contract-sensitive changes.
- Verify the process name before releasing any occupied port.
