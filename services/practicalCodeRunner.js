const vm = require('vm');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const os = require('os');
const { executePython } = require('./pythonRunnerService');
const { executeWithPaiza } = require('./remoteSandboxRunner');

// Temporary directory for sandboxed file runs
const RUNNER_DIR = process.env.VERCEL ? path.join(os.tmpdir(), 'scratch_practical') : path.join(__dirname, '..', 'scratch', 'practical_runners');
try {
  if (!fs.existsSync(RUNNER_DIR)) {
    fs.mkdirSync(RUNNER_DIR, { recursive: true });
  }
} catch (_) {}

function normalizeErrorMessage(err) {
  if (err === null || err === undefined) return null;
  if (typeof err === 'string') return err;
  if (Array.isArray(err)) {
    const joined = err.map((item) => normalizeErrorMessage(item)).filter(Boolean).join('\n');
    return joined || null;
  }
  if (typeof err === 'object') {
    const candidate = err.message ?? err.error ?? err.stderr ?? err.detail;
    if (candidate !== undefined && candidate !== err) {
      return normalizeErrorMessage(candidate);
    }
    try {
      return JSON.stringify(err);
    } catch (_) {
      return String(err);
    }
  }
  return String(err);
}

function normalize(str) {
  if (str === null || str === undefined) return '';
  if (typeof str !== 'string') str = JSON.stringify(str);
  return str
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

/**
 * 1. JavaScript / React Runner
 */
async function runJS(code, inputStr, timeoutMs = 2000) {
  const logs = [];
  const inputLines = inputStr ? String(inputStr).split(/\r?\n/) : [];
  let promptIndex = 0;
  const promptFn = (message = '') => {
    if (promptIndex < inputLines.length) {
      return inputLines[promptIndex++];
    }
    return '';
  };

  const sandbox = {
    prompt: promptFn,
    readline: promptFn,
    input: inputStr,
    console: {
      log: (...args) => logs.push(args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')),
      error: (...args) => logs.push('[ERR] ' + args.join(' ')),
      warn: (...args) => logs.push('[WARN] ' + args.join(' '))
    },
    Math, Date, JSON, parseInt, parseFloat, isNaN, isFinite,
    Array, Object, String, Number, Boolean, RegExp, Set, Map
  };

  const context = vm.createContext(sandbox);

  // Harness supports both function call, console.log, or return value
  const harness = `
    let __input = ${JSON.stringify(inputStr)};
    ${code}

    (function() {
      // If code defined a function or solution
      if (typeof solution === 'function') {
        let res = solution(__input);
        if (res !== undefined) console.log(typeof res === 'object' ? JSON.stringify(res) : String(res));
      } else if (typeof main === 'function') {
        let res = main(__input);
        if (res !== undefined) console.log(typeof res === 'object' ? JSON.stringify(res) : String(res));
      }
    })();
  `;

  const startTime = Date.now();
  try {
    const script = new vm.Script(harness, { displayErrors: true });
    script.runInContext(context, { timeout: timeoutMs });
    return {
      success: true,
      output: logs.join('\n').trim(),
      executionTimeMs: Date.now() - startTime
    };
  } catch (err) {
    let errMsg = err.message;
    if (err.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      errMsg = `Execution timed out after ${timeoutMs}ms. Infinite loop detected.`;
    }
    return {
      success: false,
      error: errMsg,
      output: logs.join('\n').trim(),
      executionTimeMs: Date.now() - startTime
    };
  }
}

/**
 * 2. Python Runner (Uses unified Python 3.11+ execution service)
 */
async function runPython(code, inputStr, timeoutMs = 3000) {
  const harness = `
import sys
import json

raw_input_data = ${JSON.stringify(inputStr || '')}

${code}

if 'solution' in globals() and callable(globals()['solution']):
    try:
        try:
            parsed = json.loads(raw_input_data)
        except Exception:
            parsed = raw_input_data
        out = globals()['solution'](parsed)
        if out is not None:
            print(out)
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
`;

  return executePython({
    code: harness,
    stdin: inputStr || '',
    timeoutMs
  });
}

/**
 * 3. Java Runner (Uses system Java 22: javac & java)
 */
function runJava(code, inputStr, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const fileId = `j_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const subDir = path.join(RUNNER_DIR, fileId);
    fs.mkdirSync(subDir, { recursive: true });

    const sourcePath = path.join(subDir, 'Main.java');

    let fullSource = code;
    // Ensure public class Main or wrapper if user didn't write class Main
    if (!fullSource.includes('class Main') && !fullSource.includes('class Solution')) {
      fullSource = `
import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        ${code}
    }
}
      `;
    } else if (fullSource.includes('class Solution') && !fullSource.includes('class Main')) {
      fullSource = fullSource.replace(/public\s+class\s+Solution/g, 'public class Main');
      fullSource = fullSource.replace(/class\s+Solution/g, 'class Main');
    }

    fs.writeFileSync(sourcePath, fullSource, 'utf8');
    const startTime = Date.now();

    // 1. Compile
    execFile('javac', [sourcePath], { timeout: 4000 }, async (compileErr, cOut, cErr) => {
      if (compileErr) {
        try { fs.rmSync(subDir, { recursive: true, force: true }); } catch (_) {}
        if (compileErr.code === 'ENOENT') {
          const remoteRes = await executeWithPaiza({
            language: 'java',
            code: fullSource,
            stdin: inputStr || '',
            timeoutMs
          });
          return resolve(remoteRes);
        }
        return resolve({
          success: false,
          isCompilationError: true,
          error: `Compilation Error:\n${(cErr || compileErr.message).trim()}`,
          output: '',
          executionTimeMs: Date.now() - startTime
        });
      }

      // 2. Execute
      const child = spawn('java', ['-Xmx128m', '-cp', subDir, 'Main'], { timeout: timeoutMs });
      let stdout = '';
      let stderr = '';

      if (inputStr) {
        child.stdin.write(inputStr + '\n');
      }
      child.stdin.end();

      child.stdout.on('data', d => stdout += d.toString());
      child.stderr.on('data', d => stderr += d.toString());

      child.on('close', (codeStatus) => {
        const executionTimeMs = Date.now() - startTime;
        try { fs.rmSync(subDir, { recursive: true, force: true }); } catch (_) {}

        if (codeStatus !== 0) {
          return resolve({
            success: false,
            error: (stderr || `Runtime Error (Exit code ${codeStatus})`).trim(),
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

      child.on('error', async (err) => {
        try { fs.rmSync(subDir, { recursive: true, force: true }); } catch (_) {}
        if (err && err.code === 'ENOENT') {
          const remoteRes = await executeWithPaiza({
            language: 'java',
            code: fullSource,
            stdin: inputStr || '',
            timeoutMs
          });
          return resolve(remoteRes);
        }
        resolve({
          success: false,
          error: `Java Execution Error: ${err.message}`,
          output: '',
          executionTimeMs: Date.now() - startTime
        });
      });
    });
  });
}

/**
 * 4. C / C++ Runner (Compiles with gcc/g++ if available, else executes in isolated remote sandbox)
 */
function runCpp(code, inputStr, timeoutMs = 3000, isC = false) {
  const compiler = isC ? 'gcc' : 'g++';
  const ext = isC ? 'c' : 'cpp';
  return new Promise((resolve) => {
    execFile(compiler, ['--version'], async (checkErr) => {
      if (!checkErr) {
        const fileId = `${ext}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const srcPath = path.join(RUNNER_DIR, `${fileId}.${ext}`);
        const binPath = path.join(RUNNER_DIR, `${fileId}${process.platform === 'win32' ? '.exe' : ''}`);

        fs.writeFileSync(srcPath, code, 'utf8');
        const startTime = Date.now();

        execFile(compiler, [srcPath, '-o', binPath], { timeout: 3500 }, (compErr, cOut, cErr) => {
          if (compErr) {
            try { fs.unlinkSync(srcPath); } catch (_) {}
            return resolve({
              success: false,
              isCompilationError: true,
              error: `Compilation Error:\n${(cErr || compErr.message).trim()}`,
              output: '',
              executionTimeMs: Date.now() - startTime
            });
          }

          const child = spawn(binPath, [], { timeout: timeoutMs });
          let stdout = '';
          let stderr = '';

          if (inputStr) child.stdin.write(inputStr + '\n');
          child.stdin.end();

          child.stdout.on('data', d => stdout += d.toString());
          child.stderr.on('data', d => stderr += d.toString());

          child.on('close', (status) => {
            const executionTimeMs = Date.now() - startTime;
            try { fs.unlinkSync(srcPath); fs.unlinkSync(binPath); } catch (_) {}
            if (status !== 0) {
              return resolve({
                success: false,
                error: (stderr || `Runtime Error (code ${status})`).trim(),
                output: stdout.trim(),
                executionTimeMs
              });
            }
            return resolve({ success: true, output: stdout.trim(), executionTimeMs });
          });

          child.on('error', async (err) => {
            try { fs.unlinkSync(srcPath); fs.unlinkSync(binPath); } catch (_) {}
            const remoteRes = await executeWithPaiza({
              language: isC ? 'c' : 'cpp',
              code,
              stdin: inputStr || '',
              timeoutMs
            });
            return resolve(remoteRes);
          });
        });
      } else {
        const remoteRes = await executeWithPaiza({
          language: isC ? 'c' : 'cpp',
          code,
          stdin: inputStr || '',
          timeoutMs
        });
        return resolve(remoteRes);
      }
    });
  });
}

/**
 * Master practical evaluation dispatcher
 */
async function evaluatePracticalCode({ code, language, domain, testCases = [] }) {
  const lang = (language || domain || 'java').toLowerCase();
  const testResults = [];
  let passedCount = 0;
  let totalTimeMs = 0;
  let compilationError = null;
  let topLevelError = null;
  let topStatus = null;

  for (let i = 0; i < testCases.length; i++) {
    const tc = testCases[i];
    let runResult;

    if (lang === 'java') {
      runResult = await runJava(code, tc.input);
    } else if (lang === 'python') {
      runResult = await runPython(code, tc.input);
    } else if (lang === 'c') {
      runResult = await runCpp(code, tc.input, 3000, true);
    } else if (lang === 'cpp' || lang === 'c++') {
      runResult = await runCpp(code, tc.input, 3000, false);
    } else {
      // react or javascript
      runResult = await runJS(code, tc.input);
    }

    totalTimeMs += (runResult.executionTimeMs || 0);
    const errText = normalizeErrorMessage(runResult.error);
    const outputText = typeof runResult.output === 'string'
      ? runResult.output
      : (runResult.output === null || runResult.output === undefined ? '' : String(runResult.output));

    if (!runResult.success) {
      const isCompileErr = Boolean(
        runResult.isCompilationError ||
        (errText && (errText.includes('Compilation Error') || errText.includes('SyntaxError') || errText.includes('IndentationError')))
      );
      if (isCompileErr && !compilationError) {
        compilationError = errText;
      }
      if (!topLevelError && errText) {
        topLevelError = errText;
      }
      if (!topStatus) {
        topStatus = runResult.isTimeout
          ? 'TIME_LIMIT_EXCEEDED'
          : isCompileErr
          ? 'COMPILATION_ERROR'
          : runResult.isRuntimeConfigError
          ? 'ERROR'
          : 'RUNTIME_ERROR';
      }
      testResults.push({
        caseNumber: i + 1,
        input: tc.input || '',
        expected: tc.expectedOutput || '',
        actual: outputText,
        passed: false,
        status: topStatus,
        error: errText || 'Execution failed',
        isHidden: false,
        executionTimeMs: runResult.executionTimeMs || 0
      });
    } else if (tc.isCustom) {
      passedCount++;
      testResults.push({
        caseNumber: i + 1,
        input: tc.input || '',
        expected: '',
        actual: outputText,
        passed: true,
        status: 'PASSED',
        error: null,
        isHidden: false,
        isCustom: true,
        executionTimeMs: runResult.executionTimeMs || 0
      });
    } else {
      const actualNorm = normalize(outputText);
      const expectedNorm = normalize(tc.expectedOutput);
      const isPassed = actualNorm === expectedNorm;

      if (isPassed) passedCount++;

      testResults.push({
        caseNumber: i + 1,
        input: tc.input || '',
        expected: tc.expectedOutput || '',
        actual: outputText,
        passed: isPassed,
        status: isPassed ? 'PASSED' : 'WRONG_ANSWER',
        error: isPassed ? null : `Output did not match expected.\nExpected: "${tc.expectedOutput}"\nGot: "${outputText}"`,
        isHidden: false,
        executionTimeMs: runResult.executionTimeMs || 0
      });
    }
  }

  const allPassed = testCases.length > 0 && passedCount === testCases.length;

  return {
    status: allPassed ? 'ACCEPTED' : (topStatus || 'WRONG_ANSWER'),
    allPassed,
    passedTests: passedCount,
    totalTests: testCases.length,
    executionTimeMs: totalTimeMs,
    compilationError,
    error: topLevelError,
    testResults
  };
}

module.exports = {
  evaluatePracticalCode,
  runJava,
  runPython,
  runJS,
  runCpp
};
