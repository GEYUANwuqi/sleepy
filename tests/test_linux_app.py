from pathlib import Path
from runpy import run_path
from unittest.mock import Mock

import pytest


@pytest.fixture
def reporter(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path))
    monkeypatch.setenv("XDG_DATA_DIRS", str(tmp_path / "system"))
    monkeypatch.setenv("LC_ALL", "zh_CN.UTF-8")
    return run_path(str(Path(__file__).resolve().parents[1] / "clients/linux/report.py"))


def test_x11_reports_localized_application_only(reporter, tmp_path, monkeypatch):
    applications = tmp_path / "applications"
    applications.mkdir()
    (applications / "bad.desktop").write_bytes(b"\xff")
    (applications / "org.example.Browser.desktop").write_text(
        "[Desktop Entry]\nName=Browser\nName[zh_CN]=浏览器\nStartupWMClass=ExampleBrowser\n"
        "[Desktop Action Private]\nName[zh_CN]=打开无痕窗口\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("DISPLAY", ":1")
    monkeypatch.setenv("XDG_SESSION_TYPE", "x11")
    x11 = Mock()
    monkeypatch.setattr(reporter["ctypes"].util, "find_library", lambda lib: lib)
    monkeypatch.setattr(reporter["ctypes"], "CDLL", lambda lib: x11)
    monkeypatch.setattr(reporter["shutil"], "which", lambda cmd: cmd)
    xprop = Mock(
        side_effect=[
            "_NET_ACTIVE_WINDOW(WINDOW): window id # 0xab",
            'WM_CLASS(STRING) = "private", "exampleBrowser"\n_NET_WM_PID:  not found.',
        ]
    )
    monkeypatch.setattr(reporter["subprocess"], "check_output", xprop)
    collect = reporter["collect"]
    assert collect()["app_name"] is None
    xprop.assert_not_called()
    monkeypatch.setitem(collect.__globals__, "COLLECT_APP", True)
    x11.XScreenSaverQueryInfo.return_value = False
    assert collect()["app_name"] is None
    xprop.assert_not_called()
    x11.XScreenSaverQueryInfo.return_value = True
    payload = collect()
    assert payload["app_name"] == "浏览器"
    assert payload["status"] is None
    assert [call.args[0] for call in xprop.call_args_list] == [
        ["xprop", "-root", "_NET_ACTIVE_WINDOW"],
        ["xprop", "-id", "0xab", "WM_CLASS", "_NET_WM_PID"],
    ]


def test_x11_name_fallbacks(reporter, monkeypatch, tmp_path):
    resolve = reporter["application_name"]
    applications = tmp_path / "applications"
    applications.mkdir()
    (applications / "org.example.Draw.desktop").write_text("[Desktop Entry]\nName=draw.io\n")
    assert resolve('WM_CLASS(STRING) = "private", "org.example.Draw"') == "draw.io"
    assert resolve('WM_CLASS(STRING) = "private", "Firefox"') == "Firefox"
    assert resolve('WM_CLASS(STRING) = "private", "org.example.App"') is None
    assert resolve('WM_CLASS(STRING) = "private", "/opt/app"') is None
    monkeypatch.setattr(reporter["os"], "readlink", lambda _: "/opt/QQ/qq.exe (deleted)")
    assert resolve("_NET_WM_PID(CARDINAL) = 123") == "QQ"
    monkeypatch.setattr(reporter["os"], "readlink", Mock(side_effect=PermissionError))
    assert resolve("_NET_WM_PID(CARDINAL) = 123") is None
