import { createServer, type Server } from 'node:net';

export interface RunLock {
  release(): Promise<void>;
}

/**
 * Binds `127.0.0.1:port` as a cross-platform Run Lock (ADR-0008). The OS frees the socket
 * when the process dies, so there is never a stale lock. Returns null when another process
 * (or another run in this process) already holds the port.
 */
export async function acquireRunLock(port: number): Promise<RunLock | null> {
  const server = createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: '127.0.0.1', port, exclusive: true }, () => resolve());
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') return null;
    throw error;
  }
  // Nobody should ever connect; drop any socket that does.
  server.on('connection', (socket) => socket.destroy());
  return { release: () => close(server) };
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}
