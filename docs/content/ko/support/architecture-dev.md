# 기술 아키텍처 및 빌드

기여자와 배포 담당자를 위한 4개 서비스 로컬 Rust 평면, 소스 개발·검증 명령, Tauri 데스크톱 패키징 및 공증 가이드입니다.

## 4개 서비스 로컬 엔진과 제어 평면

MateOne은 `rust/`(4개 상주 로컬 서비스), `apps/web/`(React 19 + Vite 8), 선택형 `java/` 제어 평면(JDK 21), `apps/desktop/`(Tauri)으로 구성됩니다.

[![MateOne 전체 아키텍처 다이어그램](../../../public/architecture.ko.png)](../../../public/architecture.ko.svg)

[![데스크톱 셸과 로컬 Rust 엔진 호출 흐름](../../../public/diagrams/ko-desktop.png)](../../../public/diagrams/ko-desktop.svg)

## 소스 개발 스택 및 검증 명령

필수 환경: Rust `1.95+`, Node.js `22.12+`, Python `3.10+`(Java 백엔드 포함 시 JDK 21 + Maven `3.9+`). 저장소 루트에서 실행합니다:

```bash
make doctor        # Check toolchain, ports, Ollama, and 30 CLIs
make dev-local     # Java-free local dev (Rust :8081-8084 + Web :5173)
make dev           # Full stack (Rust + Java :18080 + Web :5173)
make harness       # Fast static architecture & i18n checks
make harness-full  # Static checks + Rust/Java/Web tests and builds
```

> **참고:** `java/`를 수동으로 실행할 때 모듈 간 수정이 있으면 `mvn -DskipTests install` 후 `spring-boot:run`을 실행하세요.

## 데스크톱 패키징 및 서명·공증

[![데스크톱 빌드 파이프라인](../../../public/diagrams/desktop-build.ko.png)](../../../public/diagrams/desktop-build.ko.svg)

멀티 플랫폼 릴리스 패키징 및 캐시 정리 명령(저장소 루트):

```bash
# Build signed & notarized installers (check flags in script header first)
bash scripts/desktop-release.sh --all --notarize --keep-cache

# Clean large local build caches after release verification
bash scripts/desktop-clean.sh --deep
```

## 다음 단계

- 팀·혼합 배포 절차: [자체 호스팅 및 감사 가이드](../engineering/self-hosting.md)
- 환경 변수·파일 스키마: [설정 파일 스키마](config-schema.md)
- 버전별 변경 이력: [업데이트 로그](changelog.md)
