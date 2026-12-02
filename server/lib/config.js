// Every installation-specific value comes from a TP_* environment variable
// (systemd loads them from /etc/tracepoint/tracepoint.env). Defaults suit development.
import path from 'node:path';

export function loadConfig(env = process.env) {
  const home = path.resolve(env.TP_HOME || path.join(process.cwd(), 'data'));
  const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
  const cfg = {
    port: num(env.TP_PORT, 3400),
    host: env.TP_HOST || '0.0.0.0',
    home,
    dbFile: path.join(home, 'tracepoint.db'),
    projectsDir: path.join(home, 'projects'),
    uploadsDir: path.join(home, 'uploads'),
    trashDir: path.join(home, 'trash'),
    exportsDir: path.join(home, 'exports'),
    setupCodeFile: path.join(home, 'setup-code.txt'),
    webDir: path.resolve(env.TP_WEB_DIR || path.join(process.cwd(), 'dist')),
    potreeConverter: env.TP_POTREE_CONVERTER || '/opt/PotreeConverter/PotreeConverter',
    // HTTPS on the app's own port with install.sh's certificate (TP_TLS_CA: its authority, offered at /trust/).
    tls: env.TP_TLS_CERT || env.TP_TLS_KEY ? { cert: env.TP_TLS_CERT || '', key: env.TP_TLS_KEY || '', ca: env.TP_TLS_CA || '' } : null,
    // Secure cookies: always with HTTPS here; TP_SECURE_COOKIES=1 behind an HTTPS reverse proxy.
    secureCookies: env.TP_SECURE_COOKIES === '1' || !!(env.TP_TLS_CERT && env.TP_TLS_KEY),
    sessionDays: num(env.TP_SESSION_DAYS, 30),
    // A sign-in unused this many days ends (the computer was left, the cookie copied).
    sessionIdleDays: num(env.TP_SESSION_IDLE_DAYS, 7),
    maxUploadBytes: num(env.TP_MAX_UPLOAD_GB, 100) * 2 ** 30,
    trashDays: num(env.TP_TRASH_DAYS, 7),
    // The AI classification service (tools/classify/), usually through an SSH tunnel from the GPU computer.
    // Python with laspy and lazrs, for LAZ export (install.sh makes one).
    python: env.TP_PYTHON || 'python3',
    // TP_NORMALS_BACKFILL=0: existing scans do not get normals in the background (new conversions still do).
    normalsBackfill: env.TP_NORMALS_BACKFILL !== '0',
    classifyUrl: (env.TP_CLASSIFY_URL || 'http://127.0.0.1:3500').replace(/\/+$/, ''),
    // The cadastre's WFS for C-KN parcels around the clouds (INSPIRE CadastralParcel); empty: the layer is off.
    parcelsWfs: (env.TP_PARCELS_WFS || '').trim(),
  };
  if (cfg.tls && !(cfg.tls.cert && cfg.tls.key)) throw new Error('TP_TLS_CERT and TP_TLS_KEY go together: set both or neither');
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) throw new Error('TP_PORT must be a port number');
  if (!(cfg.sessionDays > 0)) throw new Error('TP_SESSION_DAYS must be positive');
  if (!(cfg.sessionIdleDays > 0)) throw new Error('TP_SESSION_IDLE_DAYS must be positive');
  if (!(cfg.maxUploadBytes > 0)) throw new Error('TP_MAX_UPLOAD_GB must be positive');
  if (!Number.isInteger(cfg.trashDays) || cfg.trashDays < 1 || cfg.trashDays > 365) throw new Error('TP_TRASH_DAYS must be 1 to 365');
  return cfg;
}
