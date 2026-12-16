/** Convert a supported PostgreSQL URL to libpq environment variables without argv secrets. */
const QUERY_ENV = Object.freeze({
  sslmode: 'PGSSLMODE', sslcert: 'PGSSLCERT', sslkey: 'PGSSLKEY', sslrootcert: 'PGSSLROOTCERT',
  sslcrl: 'PGSSLCRL', sslcrldir: 'PGSSLCRLDIR', ssl_min_protocol_version: 'PGSSLMINPROTOCOLVERSION',
  ssl_max_protocol_version: 'PGSSLMAXPROTOCOLVERSION', channel_binding: 'PGCHANNELBINDING',
  gssencmode: 'PGGSSENCMODE', connect_timeout: 'PGCONNECT_TIMEOUT', application_name: 'PGAPPNAME',
  target_session_attrs: 'PGTARGETSESSIONATTRS', options: 'PGOPTIONS', hostaddr: 'PGHOSTADDR',
});

/**
 * Only single-host postgres:// and postgresql:// URLs are accepted. Unknown or
 * ambiguous options fail closed; never include connection values in exceptions.
 * The resulting environment is still visible to privileged local processes.
 * @param {string} dsn
 * @param {Record<string, string | undefined>} [parent]
 * @returns {Record<string, string | undefined>}
 */
export function postgresEnvironment(dsn, parent = process.env) {
  let url;
  try { url = new URL(dsn); } catch { throw new Error('invalid PostgreSQL URL'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.pathname ||
      url.pathname === '/' || url.hash || url.search.includes('+')) throw new Error('unsupported PostgreSQL URL');
  let host, database, user, password;
  try {
    host = decodeURIComponent(url.hostname.replace(/^\[|\]$/g, ''));
    database = decodeURIComponent(url.pathname.slice(1));
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch { throw new Error('invalid PostgreSQL URL encoding'); }
  if (host.includes(',') || /[\s\0/]/.test(host) || !database || [database, user, password].some((value) => value.includes('\0'))) {
    throw new Error('unsupported PostgreSQL URL');
  }
  // Do not let a shell's PGHOST, PGSERVICE, PGOPTIONS or URL variables silently
  // override this target, or forward the whole DSN alongside the split fields.
  const env = Object.fromEntries(Object.entries(parent).filter(([key]) =>
    !/^PG[A-Z_]+$/.test(key) && !['SUPABASE_DB_URL', 'DATABASE_URL', 'UNDAL_SCRATCH_DB_URL'].includes(key)));
  env.PGHOST = host;
  env.PGDATABASE = database;
  env.PGCONNECT_TIMEOUT = '10';
  if (url.port) env.PGPORT = url.port;
  if (user) env.PGUSER = user;
  if (password) env.PGPASSWORD = password;
  const seen = new Set();
  for (const [key, value] of url.searchParams) {
    const variable = QUERY_ENV[key];
    if (!variable || seen.has(key) || value.includes('\0')) throw new Error('unsupported PostgreSQL URL option');
    seen.add(key);
    env[variable] = value;
  }
  return env;
}
