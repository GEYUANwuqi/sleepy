import shutil
import subprocess
from pathlib import Path

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is unavailable")
def test_android_foreground_app():
    reporter = Path(__file__).resolve().parents[1] / "clients/android/report.js"
    source = reporter.read_text(encoding="utf-8").rstrip().removesuffix("main();")
    checks = """
const assert = require("node:assert/strict");
const android = {content: {Context: {KEYGUARD_SERVICE: "keyguard"}}};
let locked = false;
const context = {getSystemService: () => ({isKeyguardLocked: () => locked})};
const device = {isScreenOn: () => true, getBattery: () => 76, isCharging: () => false};
const auto = {service: true};
const currentPackage = () => "tv.danmaku.bili";
const app = {getAppName: () => " 哔哩哔哩 "};

function check(name) {
    assert.deepEqual(collect(), {
        using: !locked, status: null, app_name: name, battery_percent: 76, charging: false
    });
}
check(null);
COLLECT_APP = true;
check("哔哩哔哩");
locked = true;
check(null);
locked = false;
auto.service = null;
check(null);
auto.service = true;
app.getAppName = pkg => pkg;
check(null);
app.getAppName = () => null;
check(null);
app.getAppName = () => { throw new Error("permission denied"); };
check(null);
app.getAppName = () => "a".repeat(511) + "🎶";
check("a".repeat(511));
"""
    subprocess.run(["node", "-"], input=source + checks, encoding="utf-8", check=True, timeout=10)
