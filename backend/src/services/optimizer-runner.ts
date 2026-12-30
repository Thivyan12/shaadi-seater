import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type OptimizerHealthResult = {
  ok: boolean;
  backend?: string;
  error?: string;
};

type PythonInvocation = {
  command: string;
  prefixArgs: string[];
};

let cachedPython: PythonInvocation | null = null;

export function resolveOptimizerScriptPath(): string {
  const candidates = [
    process.env.OPTIMIZER_SCRIPT_PATH,
    path.resolve(__dirname, "../../optimizer/cli.py"),
    path.resolve(__dirname, "../../../optimizer/cli.py"),
    path.resolve(process.cwd(), "optimizer/cli.py"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw Object.assign(
    new Error(
      "Embedded optimizer script (backend/optimizer/cli.py) was not found."
    ),
    { status: 502 }
  );
}

function runCommandWithOutput(
  command: string,
  args: string[],
  stdinText: string | null,
  timeoutMs: number
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: "utf-8",
      },
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });

    child.stdin.on("error", () => {
      // Ignore EPIPE if the child exits before consuming stdin.
    });

    if (stdinText !== null) {
      child.stdin.end(stdinText, "utf8");
    } else {
      child.stdin.end();
    }
  });
}

async function probePython(candidate: PythonInvocation): Promise<boolean> {
  try {
    const res = await runCommandWithOutput(
      candidate.command,
      [...candidate.prefixArgs, "-c", "import sys; print(sys.version_info[0])"],
      null,
      3000
    );
    return !res.timedOut && res.code === 0 && res.stdout.trim().startsWith("3");
  } catch {
    return false;
  }
}

export async function resolvePythonInvocation(): Promise<PythonInvocation> {
  if (cachedPython) {
    return cachedPython;
  }

  const configured = process.env.PYTHON_BIN?.trim();
  if (configured) {
    const custom: PythonInvocation = { command: configured, prefixArgs: [] };
    if (await probePython(custom)) {
      cachedPython = custom;
      return custom;
    }
    throw Object.assign(
      new Error(`Configured PYTHON_BIN "${configured}" is not a working Python 3 executable.`),
      { status: 502 }
    );
  }

  const scriptDir = path.dirname(resolveOptimizerScriptPath());
  const localVenvPython =
    process.platform === "win32"
      ? path.join(scriptDir, ".venv", "Scripts", "python.exe")
      : path.join(scriptDir, ".venv", "bin", "python");

  const candidates: PythonInvocation[] = [];
  if (fs.existsSync(localVenvPython)) {
    candidates.push({ command: localVenvPython, prefixArgs: [] });
  }

  if (process.platform === "win32") {
    candidates.push(
      { command: "python", prefixArgs: [] },
      { command: "py", prefixArgs: ["-3"] },
      { command: "python3", prefixArgs: [] }
    );
  } else {
    candidates.push(
      { command: "python3", prefixArgs: [] },
      { command: "python", prefixArgs: [] }
    );
  }

  for (const candidate of candidates) {
    if (await probePython(candidate)) {
      cachedPython = candidate;
      return candidate;
    }
  }

  throw Object.assign(
    new Error(
      "Python 3 runtime not found. Install Python 3 or set PYTHON_BIN in backend/.env."
    ),
    { status: 502 }
  );
}

export async function checkOptimizerHealth(): Promise<OptimizerHealthResult> {
  try {
    const scriptPath = resolveOptimizerScriptPath();
    const py = await resolvePythonInvocation();
    const res = await runCommandWithOutput(
      py.command,
      [...py.prefixArgs, scriptPath, "--health"],
      null,
      5000
    );
    if (res.timedOut || res.code !== 0) {
      return {
        ok: false,
        error: res.stderr.trim() || "Embedded optimizer health check failed.",
      };
    }
    const parsed = JSON.parse(res.stdout.trim());
    return {
      ok: parsed?.status === "ok",
      backend: typeof parsed?.backend === "string" ? parsed.backend : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Embedded optimizer unavailable.",
    };
  }
}

export async function runEmbeddedOptimizer(
  payload: Record<string, unknown>,
  timeLimitSeconds = 30
): Promise<any> {
  const scriptPath = resolveOptimizerScriptPath();
  const py = await resolvePythonInvocation();
  const timeoutMs = (Math.max(1, timeLimitSeconds) + 15) * 1000;

  let res: { code: number | null; stdout: string; stderr: string; timedOut: boolean };
  try {
    res = await runCommandWithOutput(
      py.command,
      [...py.prefixArgs, scriptPath],
      JSON.stringify(payload),
      timeoutMs
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw Object.assign(
      new Error(`Failed to launch embedded Python optimizer: ${detail}`),
      { status: 502 }
    );
  }

  if (res.timedOut) {
    throw Object.assign(
      new Error("Embedded optimizer timed out before returning a seating plan."),
      { status: 504 }
    );
  }

  if (res.code !== 0) {
    let reason = res.stderr.trim();
    try {
      const parsedErr = JSON.parse(reason);
      if (parsedErr?.error) reason = String(parsedErr.error);
    } catch {
      // Keep raw stderr text if not JSON.
    }
    throw Object.assign(
      new Error(
        `Embedded optimizer exited with code ${res.code}${reason ? `: ${reason}` : "."}`
      ),
      { status: 502 }
    );
  }

  try {
    return JSON.parse(res.stdout);
  } catch {
    throw Object.assign(
      new Error("Embedded optimizer returned invalid JSON output."),
      { status: 502 }
    );
  }
}
