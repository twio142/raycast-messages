import { ProcessError, firstLine, runProcess } from "./process.ts";

const SQLITE3 = "/usr/bin/sqlite3";

export class SqliteError extends Error {
  /** True when the failure looks like missing Full Disk Access. */
  readonly permission: boolean;

  constructor(message: string, permission: boolean) {
    super(message);
    this.name = "SqliteError";
    this.permission = permission;
  }
}

export function isPermissionMessage(text: string): boolean {
  return /authorization denied|unable to open database|operation not permitted/i.test(
    text,
  );
}

/**
 * Runs one read-only query with `/usr/bin/sqlite3 -json -readonly` and parses the rows.
 * SQL is always built by this extension; values that come from outside (ids) are integers
 * validated by the caller before being placed in the query.
 */
export async function query<T>(database: string, sql: string): Promise<T[]> {
  let result;
  try {
    result = await runProcess(SQLITE3, ["-json", "-readonly", database, sql], {
      timeout: 5000,
    });
  } catch (error) {
    const message =
      error instanceof ProcessError ? error.message : String(error);
    throw new SqliteError(message, false);
  }
  if (result.code !== 0) {
    const line =
      firstLine(result.stderr) || `sqlite3 exited with code ${result.code}`;
    throw new SqliteError(line, isPermissionMessage(result.stderr));
  }
  const stdout = result.stdout.trim();
  if (!stdout) return [];
  try {
    return JSON.parse(stdout) as T[];
  } catch {
    throw new SqliteError("Could not parse sqlite3 output", false);
  }
}

/** Accepts only safe integers, so the value can be placed in SQL directly. */
export function sqlInt(value: unknown): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new TypeError(`Not an integer: ${String(value)}`);
  }
  return String(value);
}
