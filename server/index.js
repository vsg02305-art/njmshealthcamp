import { createApp } from './app.js';
import { initializeStore } from './store.js';

const port = Number(process.env.PORT) || 3000;

async function start() {
  let storeInfo;
  try {
    storeInfo = await initializeStore();
  } catch (err) {
    console.error('[server] durable storage initialization failed:', err.message);
    process.exit(1);
  }
  console.log(
    `[store] ready mode=${storeInfo.mode} source=${storeInfo.source} restoredFromBackup=${Boolean(storeInfo.restoredFromBackup)}`,
  );

  const app = createApp();
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`NJMS Arogya Health Camp 2026 server listening on http://0.0.0.0:${port}`);
  });

  server.on('error', (err) => {
    console.error('[server] failed to start:', err.message);
    process.exit(1);
  });
}

start();
