import { createApp } from './app.js';
import { getState } from './store.js';

const port = Number(process.env.PORT) || 3000;
const app = createApp();

getState();

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`NJMS Arogya ENT Health Camp 2026 server listening on http://0.0.0.0:${port}`);
});

server.on('error', (err) => {
  console.error('[server] failed to start:', err.message);
  process.exit(1);
});
