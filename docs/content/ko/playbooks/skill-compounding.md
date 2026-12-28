# 삽질 경험을 자산으로: SKILL.md 스킬 복리 축적

서명 옵션이나 테스트 환경 설정을 매번 에이전트에게 다시 설명하면 대화를 닫는 순간 사라집니다. 검증된 다단계 절차를 `SKILL.md`로 정리해 `/skills`에 저장하면 다음 작업부터 바로 재사용할 수 있습니다.

## `/memory` · `/skills` · `/app` 구분하기

| 자산 유형 | 적합한 내용 | 예시 |
| --- | --- | --- |
| **`/memory`** | 짧은 규칙·불변 조건·금지 패턴 | "프로덕션 Rust에서 `unwrap()` 금지" |
| **`/skills`** | 재사용 절차·명령어·함정 체크리스트 | "Blender 5.x 헤드리스 렌더", "macOS 서명/공증" |
| **`/app`** | 역할별 원클릭 패키지 | "Blender 3D 스튜디오", "풀스택 개발" |

[컨텍스트와 메모리](./context-and-memory.md)와 [Blender 3D 및 MCP](../workspace/blender-mcp.md) 사례도 참고하세요.

## 좋은 `SKILL.md` 기본 구조

까다로운 문제를 해결한 직후 에이전트에게 바로 작성하게 하세요.

```text
---
name: rust-xplat-release-check
description: Run MateOne cross-platform checks before promoting a release version.
---
# Trigger
Use when preparing a release, adding OS-specific drivers, or modifying automation modules.

# Steps
1. Run `python3 scripts/check_automation_cross_platform.py`.
2. Run `cargo test -p mateone-agent-runtime --lib`.
3. Inspect `git status --short` to ensure no local scratch files are staged.

# Known pitfalls
- Always check Windows backslash paths when sanitizing uploaded filenames.
- Preserve existing Developer ID signing identity on macOS so TCC permissions survive.
```

## 가져오기, 검증 및 연결

1. `/skills`에서 `SKILL.md`를 가져오거나 붙여넣어 저장합니다.
2. **새 스레드**에서 해당 스킬을 켜고 작은 실제 작업으로 테스트해 이전 맥락 없이도 동작하는지 확인합니다.
3. 검증된 스킬은 파트너나 `/app` 카드에 연결해 두고 반복 사용합니다.

## 도구 변경 시 스킬 즉시 갱신

오래된 스킬은 없는 것보다 위험합니다. CLI 플래그나 스크립트가 바뀌면 바로 갱신하고 [자동화 엔지니어링 점검](./scheduled-engineering-audits.md)과 묶어 노후화를 조기에 찾으세요.
