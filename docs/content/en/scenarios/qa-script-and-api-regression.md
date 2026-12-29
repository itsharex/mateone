# QA Engineers Writing Automated Scripts & API Regression: OpenAPI Import to Edge-Case Tests

Right before release, QA rarely has time to cover edge cases after clicking through happy paths from raw cURL snippets or OpenAPI specs. Inside MateOne, import OpenAPI 3.x or multiline cURL directly, lock in four assertion types, generate missing boundary checks, and write runnable regression scripts in your test repo.

![MateOne API & QA Studio showing cURL/OpenAPI import, environment variables, and assertion rules.](../../../public/tutorials/v032/mateone-v032-api-studio.png)

## Scenario: Payment-Callback Regression Three Hours Before Release

Payments just updated webhook signature validation and dropped an OpenAPI snippet plus one signed cURL. You need to cover valid payloads, duplicate idempotency, missing signatures, timeouts, and invalid amounts—and save the suite for next release.

## Import OpenAPI or cURL and Add Contract Assertions

1. Open **More → API & QA Studio** and click **Import cURL** or **Import OpenAPI** 3.x to scaffold your request collection.
2. Put host URLs and secrets inside `{{BASE_URL}}` variables; history redacts sensitive headers automatically with `0600` file permissions.
3. Attach `status_equals`, `max_latency_ms`, `body_contains`, and `json_path_equals` assertions to spot contract or latency regressions instantly.

## Generate Edge Cases and Runnable Test Scripts

- Use **AI Generate Edge-Case Tests** to propose null fields, auth bypasses, duplicate submissions, and invalid enum cases.
- When ready for CI, bind your test directory and have an agent write runnable `pytest`, `vitest`, or Node test scripts verified red-then-green following [Evidence-driven debugging & TDD](../playbooks/tdd-bug-hunting.md).
- Keep code-coverage gap audits read-only so test scripts never silently alter production logic.

## Save Suites and Automate Daily Smoke Checks

- Scripts written inside a managed project receive automatic local Git snapshots before each edit.
- Schedule critical smoke suites to run before standup and summarize any failures; see [API & DevToolkit](../workspace/workbench-tools.md).

## Pre-Regression Checklist

- Confirm your active environment targets staging or sandbox—never fire test webhooks at production.
- Combine `max_latency_ms` and JSON field checks rather than asserting HTTP `200` alone.
- Attach redacted request/response pairs directly to bug tickets when assertions fail.
