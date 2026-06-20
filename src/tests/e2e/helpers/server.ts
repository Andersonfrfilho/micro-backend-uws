import { us_listen_socket_close } from 'uWebSockets.js';
import { createApp } from '../../../app';

export const TEST_PORT = 3399;
export const TEST_BASE = `http://localhost:${TEST_PORT}`;

export interface TestServer {
  baseUrl: string;
  close: () => void;
}

export async function startTestServer(): Promise<TestServer> {
  const app = createApp();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let socket: any = null;

  await new Promise<void>((resolve, reject) => {
    app.listen(TEST_PORT, (token) => {
      if (!token) {
        reject(new Error(`E2E server failed to bind port ${TEST_PORT}`));
        return;
      }
      socket = token;
      resolve();
    });
  });

  return {
    baseUrl: TEST_BASE,
    close: () => {
      if (socket) {
        us_listen_socket_close(socket);
        socket = null;
      }
    },
  };
}
