import { getLocalServerStatus, startLocalServer, stopLocalServer } from './daemon.js';

export { getLocalServerStatus };

export async function restartLocalServerHelper(): Promise<void> {
  const current = await getLocalServerStatus();
  const prev = current.state;
  await stopLocalServer();
  if (prev) {
    await startLocalServer({
      port: prev.port,
      host: prev.host,
      dataDir: prev.dataDir,
    });
  } else {
    await startLocalServer();
  }
}
