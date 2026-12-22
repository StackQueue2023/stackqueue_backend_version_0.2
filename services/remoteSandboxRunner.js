/**
 * Remote Sandboxed Compiler & Execution Service (Paiza.io)
 * Used in serverless environments (Vercel) or hosts lacking native JDK / GCC / G++ / Python binaries.
 * Executes code in isolated containers with CPU, memory, and wall-clock time limits.
 */

const PAIZA_LANGUAGE_MAP = {
  java: 'java',
  python: 'python3',
  python3: 'python3',
  py: 'python3',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  javascript: 'javascript',
  js: 'javascript'
};

async function executeWithPaiza({ language, code, stdin = '', timeoutMs = 8000 }) {
  const startTime = Date.now();
  const paizaLang = PAIZA_LANGUAGE_MAP[String(language || '').toLowerCase()];

  if (!paizaLang) {
    return {
      success: false,
      isRuntimeConfigError: true,
      error: `Unsupported language for remote sandbox: ${language}`,
      output: '',
      executionTimeMs: Date.now() - startTime
    };
  }

  try {
    const createRes = await fetch('https://api.paiza.io/runners/create.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_code: code,
        language: paizaLang,
        input: stdin === undefined || stdin === null ? '' : String(stdin),
        longpoll: true,
        longpoll_timeout: Math.min(10, Math.max(2, Math.ceil(timeoutMs / 1000))),
        api_key: process.env.PAIZA_API_KEY || 'guest'
      }),
      signal: AbortSignal.timeout(timeoutMs + 4000)
    });

    if (!createRes.ok) {
      return {
        success: false,
        isRuntimeConfigError: true,
        error: `Compiler sandbox returned HTTP ${createRes.status}. Please try again.`,
        output: '',
        executionTimeMs: Date.now() - startTime
      };
    }

    const created = await createRes.json();
    if (!created || !created.id) {
      return {
        success: false,
        isRuntimeConfigError: true,
        error: (created && created.error) || 'Failed to initialize compiler sandbox.',
        output: '',
        executionTimeMs: Date.now() - startTime
      };
    }

    let details = created;
    const deadline = Date.now() + Math.max(timeoutMs, 10000);

    while (details.status !== 'completed' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 350));
      const pollRes = await fetch(
        `https://api.paiza.io/runners/get_details.json?id=${encodeURIComponent(created.id)}&api_key=${encodeURIComponent(process.env.PAIZA_API_KEY || 'guest')}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (pollRes.ok) {
        details = await pollRes.json();
      }
    }

    const executionTimeMs = Math.max(
      1,
      Math.round((parseFloat(details.time || '0') || 0) * 1000) || (Date.now() - startTime)
    );

    if (details.status !== 'completed') {
      return {
        success: false,
        isTimeout: true,
        error: `Time Limit Exceeded (${timeoutMs}ms)`,
        output: (details.stdout || '').trim(),
        executionTimeMs
      };
    }

    // Compilation failure
    if (details.build_result === 'failure' || (details.build_exit_code && String(details.build_exit_code) !== '0')) {
      const buildErr = (details.build_stderr || details.build_stdout || 'Compilation failed').trim();
      return {
        success: false,
        isCompilationError: true,
        error: `Compilation Error:\n${buildErr}`,
        output: '',
        executionTimeMs
      };
    }

    // Timeout inside sandbox
    if (details.result === 'timeout') {
      return {
        success: false,
        isTimeout: true,
        error: `Time Limit Exceeded (${timeoutMs}ms)`,
        output: (details.stdout || '').trim(),
        executionTimeMs
      };
    }

    // Runtime failure
    const exitCode = details.exit_code !== undefined && details.exit_code !== null ? String(details.exit_code) : '0';
    if (details.result === 'failure' || exitCode !== '0') {
      const runtimeErr = (details.stderr || `Runtime Error (Exit code ${exitCode})`).trim();
      const isSyntax = runtimeErr.includes('SyntaxError') || runtimeErr.includes('IndentationError');
      return {
        success: false,
        isCompilationError: isSyntax,
        isRuntimeError: !isSyntax,
        error: runtimeErr,
        output: (details.stdout || '').trim(),
        executionTimeMs
      };
    }

    return {
      success: true,
      output: (details.stdout || '').trim(),
      executionTimeMs
    };
  } catch (err) {
    return {
      success: false,
      isRuntimeConfigError: true,
      error: err.name === 'TimeoutError' || err.name === 'AbortError'
        ? `Time Limit Exceeded (${timeoutMs}ms)`
        : 'Compiler sandbox is temporarily unreachable. Please try again.',
      output: '',
      executionTimeMs: Date.now() - startTime
    };
  }
}

module.exports = {
  executeWithPaiza
};
