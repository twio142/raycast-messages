import { spawn } from "node:child_process";

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export class ProcessError extends Error {
  readonly stderr: string;
  readonly code: number | null;

  constructor(message: string, stderr = "", code: number | null = null) {
    super(message);
    this.name = "ProcessError";
    this.stderr = stderr;
    this.code = code;
  }
}

/**
 * Runs an executable (always given by absolute path) and resolves on `close`, once all of
 * stdout has been read. Input, if any, is written in one `stdin.end()` call right after
 * spawning, because Tinycast drops later writes. A watchdog kills the child after `timeout` ms.
 */
export function runProcess(
  file: string,
  args: string[],
  options: { input?: string; timeout?: number } = {},
): Promise<ProcessResult> {
  const { input, timeout = 5000 } = options;
  return new Promise((resolve, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    const child = spawn(file, args, { stdio: ["pipe", "pipe", "pipe"] });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new ProcessError(`${file} timed out after ${timeout / 1000} s`));
    }, timeout);

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => (stdout += chunk));
    child.stderr?.on("data", (chunk: string) => (stderr += chunk));

    child.on("error", (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new ProcessError(
          `${file}: ${error.code ?? error.message}`,
          String(error.message),
        ),
      );
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });

    child.stdin?.end(input ?? "");
  });
}

export function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? ""
  );
}
