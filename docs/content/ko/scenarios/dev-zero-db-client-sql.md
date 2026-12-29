# DB GUI 클라이언트 없이 PostgreSQL·MySQL·Redis 자동 감지와 보안 감사

새 마이크로서비스를 맡으면 PostgreSQL, Redis, ClickHouse, 로컬 SQLite가 한꺼번에 엮여 있는 경우가 많습니다. 여러 클라이언트 프로그램에 접속 정보를 옮겨 적기 번거롭고, 에이전트가 제한 없이 SQL을 실행하게 두는 것도 위험합니다. MateOne은 OpenSSL 없는 순수 Rust 워크벤치로 자동 감지, ER 다이어그램, 3계층 감사를 함께 제공합니다.

![MateOne 데이터베이스 워크벤치: 자동 감지, 멀티탭 SQL, 상태 점검, 보안 감사 원장.](../../../public/tutorials/v032/mateone-v032-database.png)

## 시나리오: 첫날 3종 데이터베이스 파악하기

방금 클론한 결제 서비스의 `.env`에는 PostgreSQL, `docker-compose.yml`에는 Redis, 테스트용 SQLite 감사 DB가 함께 있습니다. 코드를 수정하기 전에 외래 키 관계, 느린 쿼리 실행 계획, 마스킹되지 않은 개인정보 컬럼을 확인해야 합니다.

## 비밀번호 복사 없이 자동 탐색으로 연결

1. **더 보기 → 데이터베이스**에서 **자동 탐색**을 누르면 평문 비밀번호를 노출하지 않고 `.env`와 `docker-compose.yml`을 스캔합니다.
2. `postgres://`, `jdbc:mysql://`, 로컬 `.db` 경로를 붙여 넣어도 자동 판별되며 내부망 DB는 SSH 터널로 연결할 수 있습니다.
3. PostgreSQL·MySQL·SQLite·ClickHouse·Redis·MSSQL·MongoDB 모두 순수 Rust 구현이라 `psql`, `mysql`, OpenSSL 별도 설치가 필요 없습니다.

## 멀티탭 SQL, 가상화 그리드, SVG ER 다이어그램

- **스키마 및 쿼리**에서 테이블과 외래 키를 병렬 로드해 PK/FK 배지와 SVG 관계선이 있는 ER 다이어그램을 그립니다. 테이블·컬럼 칩을 눌러 SQL에 바로 넣을 수 있습니다.
- 대용량 결과도 가상 스크롤로 매끄럽게 보며 표/JSON 뷰 전환 및 CSV·JSON·`INSERT SQL` 내보내기를 지원합니다.
- SQLite 쿼리가 길어지면 네이티브 interrupt로 즉시 취소할 수 있습니다.

## 에이전트가 실제 DB를 건드리기 전 3계층 가드

- **AST SQL 가드**: 실행 전 구문을 분석해 미승인 `DROP`, `TRUNCATE`, `WHERE` 없는 `DELETE`/`UPDATE`, 위험 함수를 막고 SQLite 경로 경계를 강제합니다.
- **마스킹 및 TOCTOU 토큰**: 민감 필드를 3계층으로 가리며 쓰기 작업은 **보안 및 감사**에서 발급한 1회용 TOCTOU 토큰이 있어야 실행됩니다([코드 리뷰](../workspace/diff-review.md)와 같은 확인 원칙).
- **SHA-256 해시 체인 원장**: 모든 실행 쿼리를 변조 감지 원장에 기록합니다. 자세한 내용은 [멀티 DB 워크벤치](../workspace/workbench-tools.md)를 참고하세요.

## 실전 팁

- 초기 점검은 읽기 전용으로 **상태 점검** 워크플로와 `db_explain`부터 실행하세요.
- 공유할 때는 마스킹되지 않은 화면 캡처 대신 마스킹된 CSV/JSON이나 점검 리포트를 전달하세요.
- 탐색 쿼리에는 항상 `LIMIT`을 붙이고 ER 다이어그램에서 누락된 외래 키 인덱스를 확인하세요.
