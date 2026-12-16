r"""
proxy.py
项目：作品 2《MetricPulse AI》可选本地轻量代理（零第三方依赖，仅用 Python 标准库）
用途：面试共享屏幕演示「实时真调 DeepSeek Agent」时，如遇浏览器 CORS 限制或不想在页面手动粘贴 Key，
      可在本地终端运行本脚本：
        $env:DEEPSEEK_API_KEY = "sk-你的真实Key"
        python portfolio_02_ai_anomaly_workbench\server\proxy.py
      然后在网页右上角「API 配置」切换到「本地安全代理 (http://127.0.0.1:8787/api/chat)」。
安全边界：仅监听 127.0.0.1 本机回环地址，API Key 仅从进程环境变量读取，严禁暴露至公网。
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

HOST = "127.0.0.1"
PORT = 8787
DEEPSEEK_URL = "https://api.deepseek.com/v1/chat/completions"


class ProxyHandler(BaseHTTPRequestHandler):
    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            has_key = bool(os.environ.get("DEEPSEEK_API_KEY", "").strip())
            body = json.dumps({"ok": True, "has_env_key": has_key, "model": "deepseek-chat"}).encode("utf-8")
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self.end_headers()

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/api/chat":
            self.send_response(404)
            self.end_headers()
            return

        api_key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
        auth_header = self.headers.get("Authorization", "").strip()
        if not api_key and auth_header.startswith("Bearer "):
            api_key = auth_header[7:].strip()

        if not api_key:
            body = json.dumps({"error": "Missing DEEPSEEK_API_KEY in local proxy environment"}).encode("utf-8")
            self.send_response(401)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)
            return

        content_len = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(content_len)
        req = urllib.request.Request(
            DEEPSEEK_URL,
            data=raw_body,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                resp_bytes = resp.read()
                self.send_response(resp.status)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(resp_bytes)
        except urllib.error.HTTPError as e:
            err_bytes = e.read()
            self.send_response(e.code)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(err_bytes)
        except Exception as e:  # noqa: BLE001
            body = json.dumps({"error": str(e)}).encode("utf-8")
            self.send_response(502)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)


if __name__ == "__main__":
    print(f"[MetricPulse Local Proxy] Listening on http://{HOST}:{PORT} (env key set: {bool(os.environ.get('DEEPSEEK_API_KEY'))})")
    HTTPServer((HOST, PORT), ProxyHandler).serve_forever()
