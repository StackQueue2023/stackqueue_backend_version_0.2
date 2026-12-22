from http.server import BaseHTTPRequestHandler
import hashlib
import hmac
import json
import os
import subprocess
import sys
import time


def _expected_key():
    secret = os.environ.get('JWT_SECRET') or 'stackqueue-py-exec-fallback-key'
    return hashlib.sha256(f"{secret}:sq-py-exec".encode('utf-8')).hexdigest()


class handler(BaseHTTPRequestHandler):
    def _send_json(self, status_code, payload):
        body = json.dumps(payload).encode('utf-8')
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        provided_key = self.headers.get('X-SQ-Internal-Key', '')
        expected_key = _expected_key()
        if not provided_key or not hmac.compare_digest(provided_key, expected_key):
            return self._send_json(403, {
                'success': False,
                'isRuntimeConfigError': True,
                'error': 'Unauthorized Python execution request.'
            })

        try:
            content_length = int(self.headers.get('Content-Length', 0))
            raw_body = self.rfile.read(content_length) if content_length > 0 else b'{}'
            data = json.loads(raw_body.decode('utf-8'))
        except Exception:
            return self._send_json(400, {
                'success': False,
                'error': 'Invalid JSON payload.'
            })

        code = data.get('code', '')
        stdin_data = data.get('stdin', '')
        timeout_ms = int(data.get('timeoutMs', 4000) or 4000)
        timeout_sec = max(1.0, min(10.0, timeout_ms / 1000.0))

        if not isinstance(code, str) or not code.strip():
            return self._send_json(400, {
                'success': False,
                'error': 'No Python code provided.'
            })

        if stdin_data is None:
            stdin_str = ''
        else:
            stdin_str = str(stdin_data)
            if stdin_str and not stdin_str.endswith('\n'):
                stdin_str += '\n'

        start_time = time.time()
        try:
            proc = subprocess.run(
                [sys.executable, '-c', code],
                input=stdin_str,
                capture_output=True,
                text=True,
                timeout=timeout_sec
            )
            elapsed_ms = int((time.time() - start_time) * 1000)
            stdout = (proc.stdout or '').strip()
            stderr = (proc.stderr or '').strip()

            if proc.returncode != 0:
                is_syntax = ('SyntaxError' in stderr) or ('IndentationError' in stderr)
                return self._send_json(200, {
                    'success': False,
                    'output': stdout,
                    'error': stderr or f'Process exited with code {proc.returncode}',
                    'isCompilationError': is_syntax,
                    'isRuntimeError': not is_syntax,
                    'isTimeout': False,
                    'executionTimeMs': elapsed_ms,
                    'pythonVersion': f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}'
                })

            return self._send_json(200, {
                'success': True,
                'output': stdout,
                'error': None,
                'isCompilationError': False,
                'isRuntimeError': False,
                'isTimeout': False,
                'executionTimeMs': elapsed_ms,
                'pythonVersion': f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}'
            })
        except subprocess.TimeoutExpired as exc:
            elapsed_ms = int((time.time() - start_time) * 1000)
            partial_out = (exc.stdout or '').strip() if isinstance(exc.stdout, str) else ''
            return self._send_json(200, {
                'success': False,
                'output': partial_out,
                'error': f'Time Limit Exceeded ({timeout_ms}ms)',
                'isCompilationError': False,
                'isRuntimeError': False,
                'isTimeout': True,
                'executionTimeMs': elapsed_ms
            })
        except Exception as exc:
            elapsed_ms = int((time.time() - start_time) * 1000)
            return self._send_json(500, {
                'success': False,
                'isRuntimeConfigError': True,
                'output': '',
                'error': f'Python runtime error: {str(exc)}',
                'executionTimeMs': elapsed_ms
            })
