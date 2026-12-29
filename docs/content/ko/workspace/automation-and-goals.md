# 자동화, 목표 루프 및 산출물

이 문서를 읽으면 기존 독립 팀 화면을 대체하는 파트너·그룹과 `` `/goal` `` 루프, 로컬 Cron, `.mateone/workflows`, 승인 게이트, Artifacts 및 기기 상태를 다룰 수 있습니다.

## 파트너 그룹과 `/goal` 자율 루프

기존 별도 에이전트 팀 메뉴를 정리하고 왼쪽 **파트너 및 그룹 채팅**과 `` `/goal` `` 명령으로 통합했습니다.

- **파트너·그룹**: 각 파트너에 기본 CLI, 역할 지침, 디렉터리 범위를 지정해 별도 문맥으로 협업합니다.
- **`` `/goal` `` 루프**: 장기 목표에 주기적 체크포인트를 두고 강제 종료 후 재시작 시 자동 재개합니다.

![파트너 설정 화면: 기본 엔진, 역할 지침, 스킬 연결](../../../public/screens/ko-companion.webp)

![파트너 생성 창: 로컬 CLI에 연결된 에이전트 추가](../../../public/screens/ko-hire.webp)

## 로컬 Cron 및 내장 워크플로우

- **로컬 Cron**: `~/.mateone/schedules.json`에 저장되며 탭을 닫아도 `agent-runtime`(`:8082`)이 켜져 있으면 예약 실행됩니다.
- **내장 워크플로우(`` `/workflow` ``)**: 반복 가능한 절차를 `.mateone/workflows`에 두고 MCP·플러그인과 조합합니다.
- **인간 승인 게이트**: 쓰기·배포·외부 알림 단계 전에 일시 중지해 확인을 받습니다.

![예약 작업 관리: Cron 주기와 실행 프롬프트 설정](../../../public/screens/ko-schedule.webp)

![워크플로우 승인 단계: 실행 상태 확인 및 승인](../../../public/screens/ko-workflow.webp)

![도구 호출 승인: 민감 작업 전 매개변수 검토](../../../public/screens/ko-approval.webp)

## Artifacts 산출물 및 다중 기기 상태

- **Artifacts 보관함**: HTML 프로토타입, SVG, React, PPTX, 3D 장면을 모아 봅니다(자세한 내용은 [Blender 3D 및 MCP](blender-mcp.md)).
- **기기 상태**: `relay`(`:8083`)를 통해 연결된 기기와 원격 작업 상태를 점검합니다.

> **참고:** 기존 `orca` 및 `workflow` URL은 이 페이지로 자동 리디렉션됩니다.

## 다음 단계

- MCP 기반 3D 모델링: [Blender 3D 및 MCP](blender-mcp.md)
- 팀 승인 및 자체 호스팅: [자체 호스팅 및 감사 가이드](../engineering/self-hosting.md)
- 야간 점검 루틴: [자동화 엔지니어링 점검](../playbooks/scheduled-engineering-audits.md)
