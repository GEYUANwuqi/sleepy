import ctypes
import os
import sys
from pathlib import Path
from runpy import run_path
from unittest.mock import Mock

import pytest

REPORTER = Path(__file__).resolve().parents[1] / "clients/windows/report.py"


@pytest.mark.skipif(sys.platform != "win32", reason="Requires native Win32 version resources")
def test_native_windows_version_name():
    version_name = run_path(str(REPORTER))["version_name"]
    assert version_name(str(Path(os.environ["SystemRoot"]) / "System32" / "kernel32.dll"))


def test_windows_app_uses_localized_version_resource(monkeypatch):
    translations = (ctypes.c_ushort * 2)(0x0804, 0x04B0)
    product = ctypes.create_unicode_buffer("  示例应用  ")
    resources = {
        r"\VarFileInfo\Translation": (translations, ctypes.sizeof(translations)),
        r"\StringFileInfo\080404b0\ProductName": (product, len(product)),
    }

    def query(info, key, value, length):
        if key not in resources:
            return False
        buffer, size = resources[key]
        value._obj.value = ctypes.addressof(buffer)
        length._obj.value = size
        return True

    dlls = Mock()
    dlls.version.GetFileVersionInfoSizeW.return_value = 256
    dlls.version.VerQueryValueW.side_effect = query
    monkeypatch.setattr(ctypes, "windll", dlls, raising=False)
    app_name = run_path(str(REPORTER))["windows_app_name"]
    for _ in range(2):
        assert app_name(r"C:\Program Files\Example\example.exe") == "示例应用"
    dlls.version.GetFileVersionInfoW.assert_called_once()


@pytest.mark.parametrize(
    "filename, expected",
    [("QQ.exe", "QQ"), ("qq.EXE", "QQ"), ("My.App.exe", "My.App"), ("Tool", "Tool")],
)
def test_windows_app_fallback(monkeypatch, filename, expected):
    dlls = Mock()
    dlls.version.GetFileVersionInfoSizeW.side_effect = OSError
    monkeypatch.setattr(ctypes, "windll", dlls, raising=False)
    app_name = run_path(str(REPORTER))["windows_app_name"]
    assert app_name("C:\\Private\\" + filename) == expected


def test_windows_app_only_while_enabled_and_active(monkeypatch):
    collect = run_path(str(REPORTER))["collect"]
    dlls = Mock()
    user, kernel = dlls.user32, dlls.kernel32
    kernel.GetTickCount.return_value = 0

    def image_name(handle, flags, path, size):
        path.value = r"C:\Private\QQ.exe"
        return True

    kernel.QueryFullProcessImageNameW.side_effect = image_name
    monkeypatch.setattr(ctypes, "windll", dlls, raising=False)
    assert collect()["app_name"] is None
    monkeypatch.setitem(collect.__globals__, "COLLECT_APP", True)
    kernel.GetTickCount.return_value = 300000
    assert collect()["app_name"] is None
    user.GetForegroundWindow.assert_not_called()
    kernel.GetTickCount.return_value = 0
    report = collect()
    assert report["app_name"] == "QQ"
    assert report["status"] is None
    user.GetWindowTextW.assert_not_called()
    kernel.CloseHandle.assert_called_once()
