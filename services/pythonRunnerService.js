const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { executeWithPaiza } = require('./remoteSandboxRunner');

const RUNNER_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'scratch_py_runner')
  : path.join(__dirname, '..', 'scratch', 'py_runners');

try {
  if (!fs.existsSync(RUNNER_DIR)) {
    fs.mkdirSync(RUNNER_DIR, { recursive: true });
  }
} catch (_) {}

let cachedPythonCmd = undefined; // undefined = not probed yet, null = none available locally

function getInternalExecKey() {
  const secret = process.env.JWT_SECRET || 'stackqueue-py-exec-fallback-key';
  return crypto.createHash('sha256').update(`${secret}:sq-py-exec`).digest('hex');
}

function getRemotePythonExecUrl() {
  if (process.env.PYTHON_EXEC_URL) {
    return process.env.PYTHON_EXEC_URL;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}/api/py-exec`;
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}/api/py-exec`;
  }
  return null;
}

/**
 * Probes candidate Python executables once and caches the best working Python 3 runtime.
 * Prefers Python 3.11+ when available.
 */
function detectLocalPython() {
  if (cachedPythonCmd !== undefined) {
    return cachedPythonCmd;
  }

  const candidates = [];
  if (process.env.PYTHON_PATH) {
    candidates.push({ cmd: process.env.PYTHON_PATH, prefixArgs: [] });
  }

  if (process.platform === 'win32') {
    candidates.push(
      { cmd: 'py', prefixArgs: ['-3.11'] },
      { cmd: 'python3.11', prefixArgs: [] },
      { cmd: 'python', prefixArgs: [] },
      { cmd: 'python3', prefixArgs: [] },
      { cmd: 'py', prefixArgs: ['-3'] }
    );
  } else {
    candidates.push(
      { cmd: 'python3.11', prefixArgs: [] },
      { cmd: 'python3', prefixArgs: [] },
      { cmd: 'python', prefixArgs: [] },
      { cmd: '/usr/bin/python3', prefixArgs: [] },
      { cmd: '/usr/local/bin/python3', prefixArgs: [] },
      { cmd: '/var/lang/bin/python3', prefixArgs: [] }
    );
  }

  for (const candidate of candidates) {
    try {
      const out = execFileSync(
        candidate.cmd,
        [...candidate.prefixArgs, '-c', 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")'],
        { timeout: 2500, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      ).trim();

      const major = parseInt(out.split('.')[0], 10);
      if (major >= 3) {
        cachedPythonCmd = { ...candidate, version: out };
        return cachedPythonCmd;
      }
    } catch (_) {
      // Try next candidate
    }
  }

  cachedPythonCmd = null;
  return null;
}

function executeLocalPython(pythonInfo, scriptContent, stdinStr, timeoutMs) {
  return new Promise((resolve) => {
    const fileId = `py_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const scriptPath = path.join(RUNNER_DIR, `${fileId}.py`);
    const startTime = Date.now();

    try {
      fs.writeFileSync(scriptPath, scriptContent, 'utf8');
    } catch (writeErr) {
      return resolve({
        success: false,
        isRuntimeConfigError: true,
        error: 'Python execution workspace is temporarily unavailable.',
        output: '',
        executionTimeMs: Date.now() - startTime
      });
    }

    const args = [...pythonInfo.prefixArgs, scriptPath];
    const child = spawn(pythonInfo.cmd, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      if (!settled) {
        timedOut = true;
        try { child.kill('SIGKILL'); } catch (_) {}
      }
    }, timeoutMs);

    try {
      if (stdinStr !== undefined && stdinStr !== null && String(stdinStr).length > 0) {
        child.stdin.write(String(stdinStr) + (String(stdinStr).endsWith('\n') ? '' : '\n'));
      }
      child.stdin.end();
    } catch (_) {}

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('close', (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const executionTimeMs = Date.now() - startTime;
      try { fs.unlinkSync(scriptPath); } catch (_) {}

      if (timedOut) {
        return resolve({
          success: false,
          isTimeout: true,
          error: `Time Limit Exceeded (${timeoutMs}ms)`,
          output: stdout.trim(),
          executionTimeMs
        });
      }

      if (exitCode !== 0) {
        const cleanErr = (stderr || `Process exited with code ${exitCode}`).trim();
        const isSyntax = cleanErr.includes('SyntaxError') || cleanErr.includes('IndentationError');
        return resolve({
          success: false,
          isCompilationError: isSyntax,
          isRuntimeError: !isSyntax,
          error: cleanErr,
          output: stdout.trim(),
          executionTimeMs
        });
      }

      return resolve({
        success: true,
        output: stdout.trim(),
        executionTimeMs
      });
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { fs.unlinkSync(scriptPath); } catch (_) {}

      if (err && err.code === 'ENOENT') {
        // Invalidate cache in case environment changed
        cachedPythonCmd = null;
        return resolve({
          success: false,
          enoent: true,
          isRuntimeConfigError: true,
          error: 'Python runtime is currently unavailable on this server.',
          output: '',
          executionTimeMs: Date.now() - startTime
        });
      }

      return resolve({
        success: false,
        isRuntimeConfigError: true,
        error: 'Python execution service encountered an unexpected runtime error.',
        output: '',
        executionTimeMs: Date.now() - startTime
      });
    });
  });
}

async function executeRemoteVercelPython(scriptContent, stdinStr, timeoutMs) {
  const startTime = Date.now();
  const remoteUrl = getRemotePythonExecUrl();

  if (!remoteUrl) {
    return {
      success: false,
      isRuntimeConfigError: true,
      error: 'Python 3.11 runtime is not available in this server environment.',
      output: '',
      executionTimeMs: Date.now() - startTime
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs + 4000);

    const response = await fetch(remoteUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-SQ-Internal-Key': getInternalExecKey()
      },
      body: JSON.stringify({
        code: scriptContent,
        stdin: stdinStr === undefined || stdinStr === null ? '' : String(stdinStr),
        timeoutMs
      }),
      signal: controller.signal
    });

    clearTimeout(timer);
    const data = await response.json().catch(() => null);

    if (!response.ok || !data) {
      return {
        success: false,
        isRuntimeConfigError: true,
        error: (data && data.error) || 'Python execution service is temporarily unavailable.',
        output: '',
        executionTimeMs: Date.now() - startTime
      };
    }

    return {
      success: Boolean(data.success),
      output: typeof data.output === 'string' ? data.output : '',
      error: data.error || undefined,
      isCompilationError: Boolean(data.isCompilationError),
      isRuntimeError: Boolean(data.isRuntimeError),
      isTimeout: Boolean(data.isTimeout),
      isRuntimeConfigError: Boolean(data.isRuntimeConfigError),
      executionTimeMs: data.executionTimeMs || (Date.now() - startTime)
    };
  } catch (err) {
    return {
      success: false,
      isRuntimeConfigError: true,
      error: err.name === 'AbortError'
        ? `Time Limit Exceeded (${timeoutMs}ms)`
        : 'Python execution service could not be reached. Please try again.',
      output: '',
      executionTimeMs: Date.now() - startTime
    };
  }
}

/**
 * Unified Python execution entry point used by Run Code, Run Custom Test,
 * Sample Example Validation, Configured Test Cases, and Submit Solution.
 */
async function executePython({ code, stdin = '', timeoutMs = 4000 }) {
  const localPython = detectLocalPython();

  if (localPython) {
    const localResult = await executeLocalPython(localPython, code, stdin, timeoutMs);
    if (!localResult.enoent) {
      return localResult;
    }
  }

  const remoteRes = await executeRemoteVercelPython(code, stdin, timeoutMs);
  if (!remoteRes.isRuntimeConfigError) {
    return remoteRes;
  }

  return executeWithPaiza({ language: 'python', code, stdin, timeoutMs });
}

module.exports = {
  executePython,
  detectLocalPython,
  getInternalExecKey
};
