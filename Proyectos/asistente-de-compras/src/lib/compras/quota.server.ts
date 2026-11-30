import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

let database: DatabaseSync | undefined;

/** Reserva una llamada real al proveedor, incluidos los reintentos. */
export function reserveGeminiCall() {
  const path = process.env.GEMINI_QUOTA_DB || join(homedir(), ".asistente-compras", "quota.sqlite");
  if (!database) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const connection = new DatabaseSync(path);
    try {
      connection.exec("PRAGMA busy_timeout = 1500");
      connection.exec("CREATE TABLE IF NOT EXISTS calls (time_ms INTEGER NOT NULL)");
      database = connection;
    } catch (error) {
      connection.close();
      throw error;
    }
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    const now = Date.now();
    database.prepare("DELETE FROM calls WHERE time_ms <= ?").run(now - 3_600_000);
    const result = database.prepare(
      "INSERT INTO calls SELECT ? WHERE (SELECT COUNT(*) FROM calls) < 120"
    ).run(now);
    database.exec("COMMIT");
    return result.changes === 1;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
