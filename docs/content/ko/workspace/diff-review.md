# Diff 리뷰 및 코드 반영

이 문서를 읽으면 MateOne 내장 Rust 코드 및 Git 워크벤치에서 대형 저장소를 빠르게 열고, Git 로그 그래프·Blame·줄별 코멘트를 활용해 Worktree 격리로 안전하게 반영하거나 롤백할 수 있습니다.

## 순수 Rust 코드 및 Git 워크벤치 기능

**더보기 → 코드 및 Git**(또는 오른쪽 **코드 및 터미널 → Diff**)을 열면 무거운 IDE 없이 커밋과 리뷰를 마칠 수 있습니다.

| 모듈 | 주요 기능 | 단축키 / 진입 |
| --- | --- | --- |
| Commit 패널 | 스테이징 전환, 미추적 파일 우클릭 삭제, 커밋 후 자동 갱신 | `⌘Enter` / `Ctrl+Enter` 커밋 |
| Git Log 그래프 | 브랜치·병합 선(`--no-ff` 전체 Diff 지원), 이력 필터 | 코드 및 Git → 기록 |
| 2열 Diff 및 코멘트 | 분할/통합 전환, 특정 줄 선택 후 수정 의견 첨부 | `` `/diff` `` / `` `/review` `` |
| 코드 리더 및 Blame | 대형 저장소 빠른 열람, 줄별 작성자·시각 표시 | 파일 트리 / OS 우클릭 연동 |
| PR 워크벤치 | 코드 열람과 동일 화면에 통합, 대화 수정과 직결 | 코드 및 Git → PR |

## 변경 리뷰, 줄별 코멘트 및 부분 반영

1. `` `/diff` ``로 현재 변경 사항을 열거나 `` `/review` ``로 `@git-diff`를 첨부해 리뷰를 실행합니다.
2. 의심되는 줄을 선택해 코멘트를 적고, 입력창에서 문구를 확인한 뒤 CLI로 전송합니다.
3. 검증된 변경만 반영하고 나머지 파일은 미스테이징으로 두거나 폐기합니다.

![Diff 리뷰 패널: 줄별 변경 확인 및 인라인 코멘트](../../../public/screens/ko-diff.webp)

[TODO: 截图/GIF - 순수 Rust 코드 및 Git 워크벤치(Git Log 토폴로지, 2열 Diff, 우클릭 메뉴 강조)]

## Worktree 격리 및 안전 롤백

여러 파일을 고치는 리팩터링이나 병렬 실험은 독립 Git Worktree에서 수행하세요. 병합·복구 전 저장소 루트에서 상태를 점검합니다:

```bash
# Inspect branch status, worktrees, and merge commit diff safely
git status -s
git worktree list
git log --oneline --graph -n 10
```

> **참고:** `--no-ff` 병합 커밋은 `-m --first-parent`로 전체 변경 파일을 표시합니다. Worktree 디렉터리가 외부에서 삭제되어도 `500` 오류 대신 상위 저장소로 자동 복귀합니다.

## 다음 단계

- SSH·DB·API 테스트 통합 사용: [통합 개발 워크벤치](workbench-tools.md)
- 자동 검증 게이트 적용: [적대적 코드 리뷰](../playbooks/adversarial-review.md)
- 충돌 없는 병렬 수정: [병렬 Worktree](../playbooks/parallel-worktrees.md)
