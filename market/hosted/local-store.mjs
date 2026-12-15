import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
const db = new DatabaseSync("private/model-hosting.sqlite");
db.exec(
  "CREATE TABLE IF NOT EXISTS blobs(path TEXT PRIMARY KEY, value TEXT, etag TEXT, expiry INTEGER)",
);
const lookup = (path) =>
  db
    .prepare("SELECT * FROM blobs WHERE path=? AND expiry>?")
    .get(path, Date.now());
export async function get(path) {
  const row = lookup(path);
  if (row)
    return { statusCode: 200, stream: row.value, blob: { etag: row.etag } };
}
export async function head(path) {
  return { etag: lookup(path)?.etag };
}
export async function put(path, value, options) {
  const old = lookup(path);
  if (
    (options.ifMatch && options.ifMatch !== old?.etag) ||
    (!options.allowOverwrite && old)
  )
    throw Error("precondition");
  const etag = randomUUID();
  db.prepare("INSERT OR REPLACE INTO blobs VALUES(?,?,?,?)").run(
    path,
    value,
    etag,
    options.ttlDays
      ? Date.now() + 86400000 * options.ttlDays
      : Number.MAX_SAFE_INTEGER,
  );
  return { etag };
}
export async function list({ prefix, cursor, limit = 1000 }) {
  const rows = db
    .prepare(
      "SELECT path AS pathname FROM blobs WHERE substr(path,1,length(?))=? AND expiry>? AND path>? ORDER BY path LIMIT ?",
    )
    .all(prefix, prefix, Date.now(), cursor || "", limit + 1);
  return {
    blobs: rows.slice(0, limit),
    hasMore: rows.length > limit,
    cursor: rows[limit - 1]?.pathname,
  };
}
export async function del(path) {
  db.prepare("DELETE FROM blobs WHERE path=?").run(path);
}
function purge() {
  db.prepare("DELETE FROM blobs WHERE expiry<=?").run(Date.now());
}
purge();
setInterval(purge, 60000).unref();
