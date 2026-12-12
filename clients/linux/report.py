"""Standalone Linux reporter. Fill in the settings below, then run this file."""

import argparse
import ctypes
import ctypes.util
import json
import os
import re
import shutil
import subprocess
import sys
import time
from configparser import ConfigParser
from configparser import Error as ConfigError
from functools import cache
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from pathlib import Path
from urllib.parse import urlsplit

# 填写本站根地址和后台为这台设备生成的 Key。
SITE_URL = ""
DEVICE_KEY = ""
COLLECT_APP = False  # 需要 X11 和 xprop，仅采集前台应用名，不读取窗口标题。


@cache
def desktop_names():
    """Index launcher names once, with user entries taking precedence."""
    home = os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share"
    dirs = os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share"
    locale = os.getenv("LC_ALL") or os.getenv("LC_MESSAGES") or os.getenv("LANG", "")
    locale = locale.split(".")[0].split("@")[0]
    keys = (f"Name[{locale}]", f"Name[{locale.split('_')[0]}]", "Name")
    names = {}
    for root in (home, *dirs.split(os.pathsep)):
        if not Path(root).is_absolute():
            continue
        for path in (Path(root) / "applications").glob("*.desktop"):
            config = ConfigParser(interpolation=None, strict=False)
            try:
                config.read(path, encoding="utf-8")
                entry = config["Desktop Entry"]
            except (ConfigError, KeyError, UnicodeError):
                continue
            if entry.get("Type", "Application") != "Application":
                continue
            for key in keys:
                if name := entry.get(key):
                    names.setdefault(path.stem.casefold(), name)
                    if wm_class := entry.get("StartupWMClass"):
                        names.setdefault(wm_class.casefold(), name)
                    break
    return names


def application_name(properties):
    # Only use the class, never the instance or window title.
    match = re.search(r'^WM_CLASS\(STRING\) = "[^"\n]*", "([^"\n]+)"$', properties, re.MULTILINE)
    candidates = [match[1]] if match else []
    pid = re.search(r"^_NET_WM_PID\(CARDINAL\) = (\d+)$", properties, re.MULTILINE)
    if pid:
        try:
            exe = os.readlink(f"/proc/{pid[1]}/exe").removesuffix(" (deleted)")
            candidates.append(Path(exe).name)
        except OSError:
            pass
    if not candidates:
        return None
    names = desktop_names()
    labels = [names[c.casefold()] for c in candidates if c.casefold() in names]
    for candidate in labels + candidates:
        name = re.sub(r"\.(exe|appimage)$", "", candidate, flags=re.IGNORECASE).strip()
        if not name or not name.isprintable() or "/" in name or "\\" in name:
            continue
        # A dotted ID is a poor fallback, but a launcher can legitimately be named draw.io.
        if candidate not in labels and re.fullmatch(r"(?:[\w-]+\.)+[\w-]+", name):
            continue
        return "QQ" if name.casefold() == "qq" else name[:512]
    return None


def linux_activity(collect_app):
    if os.environ.get("XDG_SESSION_TYPE") == "wayland" or not os.environ.get("DISPLAY"):
        return None, None
    using, app_name = None, None
    x11_name, xss_name = ctypes.util.find_library("X11"), ctypes.util.find_library("Xss")
    if x11_name and xss_name:

        class ScreenSaverInfo(ctypes.Structure):
            _fields_ = [
                ("window", ctypes.c_ulong),
                ("state", ctypes.c_int),
                ("kind", ctypes.c_int),
                ("til_or_since", ctypes.c_ulong),
                ("idle", ctypes.c_ulong),
                ("eventMask", ctypes.c_ulong),
            ]

        x11, xss = ctypes.CDLL(x11_name), ctypes.CDLL(xss_name)
        x11.XOpenDisplay.argtypes, x11.XOpenDisplay.restype = [ctypes.c_char_p], ctypes.c_void_p
        x11.XDefaultRootWindow.argtypes, x11.XDefaultRootWindow.restype = (
            [ctypes.c_void_p],
            ctypes.c_ulong,
        )
        x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
        xss.XScreenSaverQueryInfo.argtypes = [
            ctypes.c_void_p,
            ctypes.c_ulong,
            ctypes.POINTER(ScreenSaverInfo),
        ]
        display = x11.XOpenDisplay(None)
        if display:
            try:
                info = ScreenSaverInfo()
                if xss.XScreenSaverQueryInfo(
                    display, x11.XDefaultRootWindow(display), ctypes.byref(info)
                ):
                    using = info.idle < 300000 and info.state != 1
            finally:
                x11.XCloseDisplay(display)
    if collect_app and using and shutil.which("xprop"):
        try:
            result = subprocess.check_output(
                ["xprop", "-root", "_NET_ACTIVE_WINDOW"],
                text=True,
                stderr=subprocess.DEVNULL,
                timeout=1,
            )
            window = re.search(r"0x[\da-fA-F]+", result)
            if window and int(window[0], 16):
                result = subprocess.check_output(
                    ["xprop", "-id", window[0], "WM_CLASS", "_NET_WM_PID"],
                    text=True,
                    stderr=subprocess.DEVNULL,
                    timeout=1,
                )
                app_name = application_name(result)
        except (subprocess.SubprocessError, OSError, UnicodeError):
            pass
    return using, app_name


def battery_status():
    for path in sorted(Path("/sys/class/power_supply").glob("*")):
        try:
            if (path / "type").read_text().strip() != "Battery":
                continue
        except OSError:
            continue
        try:
            percent = int((path / "capacity").read_text().strip())
        except (ValueError, OSError):
            percent = None
        try:
            state = (path / "status").read_text().strip()
        except OSError:
            state = ""
        charging = (
            state == "Charging"
            if state in ("Charging", "Discharging", "Full", "Not charging")
            else None
        )
        return percent if percent is not None and 0 <= percent <= 100 else None, charging
    return None, None


def collect():
    percent, charging = battery_status()
    try:
        using, app_name = linux_activity(COLLECT_APP)
    except (OSError, AttributeError):
        using, app_name = None, None
    return {
        "using": using,
        "app_name": app_name,
        "status": None,
        "battery_percent": percent,
        "charging": charging,
    }


def endpoint(key):
    url = urlsplit(SITE_URL.strip())
    if (
        url.scheme not in ("http", "https")
        or not url.hostname
        or url.username is not None
        or url.password is not None
        or url.path not in ("", "/")
        or url.query
        or url.fragment
    ):
        raise ValueError("请在脚本顶部填写站点根地址 SITE_URL，例如 https://sleepy.example.com")
    if not key or not key.isascii() or not all(33 <= ord(char) <= 126 for char in key):
        raise ValueError("请在脚本顶部填写当前上报模式对应的 Key。")
    # Validate the port before starting the retry loop.
    _ = url.port
    return url


def send_report(url, path, key, payload):
    connection_type = HTTPSConnection if url.scheme == "https" else HTTPConnection
    connection = connection_type(url.hostname, port=url.port, timeout=10)
    try:
        connection.request(
            "POST",
            path,
            json.dumps(payload).encode(),
            {"Authorization": "Bearer " + key, "Content-Type": "application/json"},
        )
        status = connection.getresponse().status
    finally:
        connection.close()
    if status == 204:
        return
    if status in (401, 403, 422):
        raise SystemExit(f"上报被拒绝（HTTP {status}），请检查 Key、启用状态和字段。")
    raise OSError(f"上报失败（HTTP {status}）")


def run(url, interval):
    previous, last, delay = None, 0, 2
    while True:
        payload = collect()
        if payload != previous or time.monotonic() - last >= interval:
            try:
                send_report(url, "/api/device/report", DEVICE_KEY, payload)
            except (OSError, HTTPException) as exc:
                print(f"上报失败（{type(exc).__name__}），{delay} 秒后重试。", file=sys.stderr)
                time.sleep(delay)
                delay = min(delay * 2, 60)
                continue
            previous, last, delay = payload, time.monotonic(), 2
        time.sleep(2)


def main():
    if sys.platform == "win32":
        for stream in (sys.stdout, sys.stderr):
            if stream is not None and not stream.isatty():
                stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command")
    periodic = commands.add_parser("run", help="持续采集并上报（默认）")
    periodic.add_argument("--interval", type=int, default=30, help="定期上报间隔，单位秒")
    once = commands.add_parser("report", help="上报一次后退出")
    once.add_argument("--json", help="手动指定 JSON 对象，省略则采集当前状态")
    args = parser.parse_args()
    try:
        url = endpoint(DEVICE_KEY)
        if args.command == "report":
            payload = json.loads(args.json) if args.json is not None else collect()
            if not isinstance(payload, dict):
                raise ValueError("上报内容必须是 JSON 对象。")
            send_report(url, "/api/device/report", DEVICE_KEY, payload)
            print("上报成功。")
        else:
            interval = getattr(args, "interval", 30)
            if not 5 <= interval <= 3600:
                parser.error("--interval 必须在 5 到 3600 秒之间")
            run(url, interval)
    except ValueError as exc:
        parser.error(str(exc))
    except (OSError, HTTPException) as exc:
        raise SystemExit(f"无法完成上报（{type(exc).__name__}），请检查站点地址和网络。") from None
    except KeyboardInterrupt:
        return


if __name__ == "__main__":
    main()
