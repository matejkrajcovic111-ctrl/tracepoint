// Starts tracepoint: configuration, database, conversion queue, live hub, web server (http, or https with TP_TLS_*).
import fs from 'node:fs';
import { createApp } from './app.js';
import { ensureSetupCode, pruneSessions } from './lib/auth.js';
import { loadConfig } from './lib/config.js';
import { converterMessage, createConverter } from './lib/convert.js';
import { openDb } from './lib/db.js';
import { createLiveHub } from './lib/live.js';
import { guardProcess } from './lib/processguard.js';
import { startTrashSweeper } from './lib/trash.js';
import { createWebServer } from './lib/webserver.js';

guardProcess();
const cfg = loadConfig();
for (const dir of [cfg.home, cfg.projectsDir, cfg.uploadsDir, cfg.trashDir]) fs.mkdirSync(dir, { recursive: true });

const db = openDb(cfg.dbFile);
pruneSessions(db);
const live = createLiveHub({ db, sessionIdleDays: cfg.sessionIdleDays });
const converter = createConverter({
  cfg,
  db,
  onEvent: (ev) => {
    if (ev.areaId != null) {
      // An area's build: its masters and its worker follow it.
      const area = db.prepare('SELECT project_id, worker_id FROM areas WHERE id = ?').get(ev.areaId);
      if (area) live.send((u) => u.role === 'master' || u.id === area.worker_id, converterMessage(ev, area.project_id));
      return;
    }
    const scan = db.prepare('SELECT project_id FROM scans WHERE id = ?').get(ev.scanId);
    live.send((u) => u.role === 'master', converterMessage(ev, scan?.project_id));
  },
});

const app = createApp({ cfg, db, converter, live });
const { server, web, scheme } = createWebServer(app, cfg.tls);
live.attach(web);

const code = ensureSetupCode(db, cfg.setupCodeFile);
server.listen(cfg.port, cfg.host, () => {
  console.log(`tracepoint listening on ${scheme}://${cfg.host}:${cfg.port}`);
  if (code) console.log(`No account yet. Open the address above and use the setup code ${code} to create the master account.`);
  converter.resume();
  startTrashSweeper(db, cfg);
});

const stop = () => {
  live.close();
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
