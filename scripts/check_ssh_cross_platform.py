#!/usr/bin/env python3
"""Static cross-platform & security gate for MateOne SSH & Ops modules."""

from __future__ import annotations

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

SSH_CRATES = [
    ROOT / "rust" / "crates" / "ops-platform",
    ROOT / "rust" / "crates" / "ssh-core",
    ROOT / "rust" / "crates" / "ssh-audit",
    ROOT / "rust" / "crates" / "ssh-agent-tools",
]

EXTRA_PROD_RS = [
    ROOT / "apps" / "desktop" / "src-tauri" / "src" / "ssh_bridge.rs",
    ROOT / "rust" / "crates" / "agent-runtime" / "src" / "server_ssh.rs",
    ROOT / "rust" / "crates" / "agent-runtime" / "src" / "ssh_tool_registry.rs",
    ROOT / "rust" / "crates" / "mcp-gateway" / "src" / "ssh_tools.rs",
]

FORBIDDEN_C_DEPS = ("openssl-sys", "libssh2-sys", "libsecret", "aws-lc-sys", "crypto-openssl")
UNWRAP_RE = re.compile(r"\.(?:unwrap|expect)\(")


def strip_test_module(src: str) -> str:
    idx = src.find("#[cfg(test)]")
    return src if idx < 0 else src[:idx]


def main() -> int:
    errors: list[str] = []

    for crate in SSH_CRATES:
        cargo = crate / "Cargo.toml"
        if not cargo.is_file():
            errors.append(f"Missing Cargo.toml: {cargo.relative_to(ROOT)}")
            continue
        manifest_text = cargo.read_text(encoding="utf-8")
        for dep in FORBIDDEN_C_DEPS:
            if dep in manifest_text:
                errors.append(f"Forbidden C dependency '{dep}' in {cargo.relative_to(ROOT)}")

        for rs in sorted((crate / "src").rglob("*.rs")):
            prod = strip_test_module(rs.read_text(encoding="utf-8"))
            for lineno, line in enumerate(prod.splitlines(), start=1):
                if line.lstrip().startswith("//"):
                    continue
                if UNWRAP_RE.search(line):
                    errors.append(
                        f"Production unwrap/expect in {rs.relative_to(ROOT)}:{lineno}: {line.strip()}"
                    )

    for rs in EXTRA_PROD_RS:
        if not rs.is_file():
            errors.append(f"Missing expected file: {rs.relative_to(ROOT)}")
            continue
        prod = strip_test_module(rs.read_text(encoding="utf-8"))
        for lineno, line in enumerate(prod.splitlines(), start=1):
            if line.lstrip().startswith("//"):
                continue
            if UNWRAP_RE.search(line):
                errors.append(
                    f"Production unwrap/expect in {rs.relative_to(ROOT)}:{lineno}: {line.strip()}"
                )

    ssh_web_dir = ROOT / "apps" / "web" / "src" / "features" / "ssh"
    for tsx in sorted(ssh_web_dir.rglob("*.tsx")):
        text = tsx.read_text(encoding="utf-8")
        if re.search(r"<select\b", text):
            errors.append(f"Forbidden native <select> in {tsx.relative_to(ROOT)}")

    if errors:
        for e in errors:
            print(f"[SSH-CHECK-FAIL] {e}", file=sys.stderr)
        return 1

    print(
        "[SSH-CHECK-OK] 0 prod unwrap/expect, 0 forbidden C deps, 0 native <select> across SSH/Ops modules."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
