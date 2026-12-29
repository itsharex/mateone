# 技术架构与桌面端构建

面向贡献者与桌面端维护者：本页说明 MateOne 四服务 Rust 执行平面、源码联调与门禁命令，以及 Tauri 桌面端多端打包签名流程。

## 四服务本地引擎与控制平面

MateOne 由 `rust/`（4 个常驻本地服务 + 多个核心 crate）、`apps/web/`（React 19 + Vite 8）、可选 `java/`（JDK 21 控制平面）与 `apps/desktop/`（Tauri 外壳）组成。

[![MateOne 总体架构图](../../../public/architecture.zh-CN.png)](../../../public/architecture.zh-CN.svg)

[![桌面端与本机引擎调用链路](../../../public/diagrams/zh-CN-desktop.png)](../../../public/diagrams/zh-CN-desktop.svg)

## 源码开发栈与验证命令

环境前提：Rust `1.95+`、Node.js `22.12+`、Python `3.10+`（联调团队后端时需 JDK 21 + Maven `3.9+`）。在仓库根目录执行：

```bash
make doctor        # Check toolchain, ports, Ollama, and 30 CLIs
make dev-local     # Java-free local dev (Rust :8081-8084 + Web :5173)
make dev           # Full stack (Rust + Java :18080 + Web :5173)
make harness       # Fast static architecture & i18n checks
make harness-full  # Static checks + Rust/Java/Web tests and builds
```

> **注意**：若手动分终端启动 `java/`，修改跨模块代码后需先运行 `mvn -DskipTests install` 再执行 `spring-boot:run`。

## 桌面端打包与签名公证

[![桌面端打包流程](../../../public/diagrams/desktop-build.zh-CN.png)](../../../public/diagrams/desktop-build.zh-CN.svg)

多端正式发布打包与本地缓存清理命令（仓库根目录）：

```bash
# Build signed & notarized installers (check flags in script header first)
bash scripts/desktop-release.sh --all --notarize --keep-cache

# Clean large local build caches after release verification
bash scripts/desktop-clean.sh --deep
```

## 下一步

- 部署团队版与混合架构：[私有化部署与权限审计](../engineering/self-hosting.md)
- 环境变量与本地数据 Schema：[配置文件 Schema](config-schema.md)
- 查看各版本变更记录：[更新日志](changelog.md)
