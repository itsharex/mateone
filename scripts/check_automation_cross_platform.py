#!/usr/bin/env python3
"""Static cross-platform & hygiene gate for MateOne Browser/Computer/Android automation."""

from __future__ import annotations

import base64
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
RUNTIME_SRC = ROOT / "rust" / "crates" / "agent-runtime" / "src"

REQUIRED_DRIVER_FNS = (
    "frontmost_os_pid",
    "list_os_apps",
    "list_os_windows",
    "capture_desktop_png",
    "inspect_window_ax",
    "launch_os_app",
    "perform_os_pointer",
    "perform_os_type_text",
    "perform_os_key_press",
    "perform_os_hotkey",
    "perform_os_scroll",
    "bring_os_pid_front",
    "set_os_window_frame",
)

OS_DRIVERS = (
    RUNTIME_SRC / "computer_platform_macos.rs",
    RUNTIME_SRC / "computer_platform_windows.rs",
    RUNTIME_SRC / "computer_platform_linux.rs",
)

MAX_LINES = 750
UNWRAP_RE = re.compile(r"\.(?:unwrap|expect)\(")
FORBIDDEN = base64.b64decode("Y2luZHk=").decode("ascii").lower()


def strip_test_module(src: str) -> str:
    idx = src.find("#[cfg(test)]")
    return src if idx < 0 else src[:idx]


def main() -> int:
    errors: list[str] = []

    rust_files = sorted(
        list(RUNTIME_SRC.glob("browser_*.rs"))
        + list(RUNTIME_SRC.glob("server_browser_*.rs"))
        + list(RUNTIME_SRC.glob("computer_*.rs"))
        + [RUNTIME_SRC / "android_use.rs", RUNTIME_SRC / "server_computer_use.rs"]
    )
    js_files = sorted((ROOT / "apps" / "chrome-extension").rglob("*.js"))
    tsx_files = sorted(
        list((ROOT / "apps" / "web" / "src" / "features" / "settings").glob("*Browser*.tsx"))
        + list((ROOT / "apps" / "web" / "src" / "features" / "settings").glob("*Computer*.tsx"))
        + list((ROOT / "apps" / "web" / "src" / "features" / "settings").glob("*Android*.tsx"))
    )

    for rs in rust_files:
        if not rs.is_file():
            errors.append(f"Missing expected file: {rs.relative_to(ROOT)}")
            continue
        text = rs.read_text(encoding="utf-8")
        line_count = len(text.splitlines())
        if line_count > MAX_LINES:
            errors.append(f"File exceeds {MAX_LINES} lines ({line_count}): {rs.relative_to(ROOT)}")
        if FORBIDDEN in text.lower():
            errors.append(f"Forbidden token in {rs.relative_to(ROOT)}")
        if rs.name.endswith("_tests.rs"):
            continue
        prod = strip_test_module(text)
        for lineno, line in enumerate(prod.splitlines(), start=1):
            if line.lstrip().startswith("//"):
                continue
            if UNWRAP_RE.search(line):
                errors.append(f"Production unwrap/expect in {rs.relative_to(ROOT)}:{lineno}: {line.strip()}")

    for f in js_files + tsx_files:
        text = f.read_text(encoding="utf-8")
        line_count = len(text.splitlines())
        if line_count > MAX_LINES:
            errors.append(f"File exceeds {MAX_LINES} lines ({line_count}): {f.relative_to(ROOT)}")
        if FORBIDDEN in text.lower():
            errors.append(f"Forbidden token in {f.relative_to(ROOT)}")

    for driver in OS_DRIVERS:
        if not driver.is_file():
            errors.append(f"Missing OS driver: {driver.relative_to(ROOT)}")
            continue
        text = driver.read_text(encoding="utf-8")
        for fn_name in REQUIRED_DRIVER_FNS:
            if not re.search(rf"\bpub fn {fn_name}\s*\(", text):
                errors.append(f"Missing `pub fn {fn_name}` in {driver.relative_to(ROOT)}")

    if errors:
        for e in errors:
            print(f"[AUTOMATION-XPLAT-FAIL] {e}", file=sys.stderr)
        return 1

    print(
        f"[AUTOMATION-XPLAT-OK] {len(rust_files)} Rust + {len(js_files)} JS + {len(tsx_files)} TSX files checked: "
        f"all <= {MAX_LINES} lines, 0 prod unwrap/expect, 3 OS drivers at full 13-fn parity."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
