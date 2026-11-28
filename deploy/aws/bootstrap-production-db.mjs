import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const [profile, expectedAccount, host, masterSecret, localPort, caFile] = process.argv.slice(2);
const region = "ap-northeast-2";
if (!profile || !/^\d{12}$/.test(expectedAccount ?? "") || !host?.endsWith(".ap-northeast-2.rds.amazonaws.com")
    || !masterSecret || !/^\d{1,5}$/.test(localPort ?? "") || !caFile) {
  throw new Error("Usage: node bootstrap-production-db.mjs PROFILE ACCOUNT RDS_HOST MASTER_SECRET LOCAL_PORT CA_FILE");
}

function aws(args, input) {
  return execFileSync("aws", ["--profile", profile, "--region", region, "--no-cli-pager", ...args], {
    encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

if (aws(["sts", "get-caller-identity", "--query", "Account", "--output", "text"]) !== expectedAccount
    || !masterSecret.startsWith(`arn:aws:secretsmanager:${region}:${expectedAccount}:secret:rds!`)) {
  throw new Error("Unexpected account for the RDS master secret");
}

const runtimes = [
  { key: "LINE_DATABASE_URL", database: "digiman_production_line", role: "digiman_runtime_production_line" },
  { key: "OPERATOR_DATABASE_URL", database: "digiman_preview_voice", role: "digiman_runtime_preview_voice" },
];
const secretId = "doredore-production/database";
const secretArgs = ["--secret-id", secretId, "--query", "SecretString", "--output", "text"];
let settings;
try {
  settings = JSON.parse(aws(["secretsmanager", "get-secret-value", ...secretArgs]));
} catch (error) {
  if (!error.stderr?.includes("ResourceNotFoundException")) throw new Error("Could not read the runtime database secret");
  settings = Object.fromEntries(runtimes.map(({ key, database, role }) => [key,
    `postgresql://${role}:${randomBytes(36).toString("base64url")}@${host}/${database}?sslmode=verify-full`,
  ]));
  aws(["secretsmanager", "create-secret", "--name", secretId, "--secret-string", "file:///dev/stdin"], JSON.stringify(settings));
}

const admin = JSON.parse(aws(["secretsmanager", "get-secret-value", "--secret-id", masterSecret, "--query", "SecretString", "--output", "text"]));
const connection = {
  ...process.env,
  PGHOST: host,
  PGHOSTADDR: "127.0.0.1",
  PGPORT: localPort,
  PGSSLROOTCERT: caFile,
  PGSSLMODE: "verify-full",
  PGCONNECT_TIMEOUT: "8",
};
const tables = "line_agent_aliases, line_agent_call_attempts, line_agent_events, line_agent_requests";
const schema = readFileSync(new URL("../../drizzle/0009_line_agent.sql", import.meta.url), "utf8");

function sql(database, credentials, input, failure) {
  try {
    return execFileSync("psql", ["-X", "--no-password", "-qAt", "--set", "ON_ERROR_STOP=1", "--dbname", database], {
      encoding: "utf8", input, env: { ...connection, PGUSER: credentials.username, PGPASSWORD: credentials.password },
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch {
    throw new Error(failure);
  }
}

for (const { key, database, role } of runtimes) {
  const url = new URL(settings[key]);
  if (url.host !== host || url.pathname !== `/${database}` || url.username !== role
      || url.search !== "?sslmode=verify-full" || !/^[A-Za-z0-9_-]{48}$/.test(url.password)) {
    throw new Error(`Unexpected connection settings for ${key}`);
  }
  sql("postgres", admin, `
    SELECT 'CREATE ROLE ${role} LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}')
    \\gexec
    ALTER ROLE ${role} PASSWORD '${url.password}';
    SELECT 'CREATE DATABASE ${database}' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${database}')
    \\gexec
    REVOKE ALL ON DATABASE ${database} FROM PUBLIC;
    GRANT CONNECT ON DATABASE ${database} TO ${role};
  `, `Unable to provision ${database}`);
  const exists = sql(database, admin, "SELECT to_regclass('public.line_agent_events') IS NOT NULL;", `Unable to inspect ${database}`);
  sql(database, admin, `
    BEGIN;
    ${exists === "f" ? schema : ""}
    REVOKE ALL ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO ${role};
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ${tables} TO ${role};
    COMMIT;
  `, `Unable to initialize ${database}`);
  const accessible = sql(database, { username: role, password: url.password }, `
    BEGIN;
    INSERT INTO line_agent_events (event_id, received_at) VALUES ('bootstrap-check', now()) ON CONFLICT DO NOTHING;
    SELECT count(*) FROM line_agent_events WHERE event_id = 'bootstrap-check';
    ROLLBACK;
  `, `Runtime connection failed for ${database}`);
  if (accessible !== "1") throw new Error(`Runtime verification failed for ${database}`);
  console.log(`${database} initialized and verified over TLS`);
}
