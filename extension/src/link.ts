/** Requests and the live event stream, made by the extension so the token never enters the page. */
import * as http from 'node:http';
import type { Address, Server } from './server.js';

const PATHS = /^\/(api\/|health$)/;

export async function request(server: Server, path: string, body: unknown): Promise<{ status: number; data: unknown }> {
  if (!PATHS.test(path)) return { status: 400, data: { error: 'That address is not part of Codeville' } };
  const once = async (a: Address): Promise<{ status: number; data: unknown }> => {
    const r = await fetch(`http://127.0.0.1:${a.port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-cv-token': a.token, 'x-cv-app': 'vscode' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  try {
    return await once(await server.address());
  } catch (err) {
    // fetch throws a TypeError without having reached the server only when nothing listens there. A request that may
    // have arrived is never sent twice: it could start an agent twice.
    const refused = (err as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED';
    if (refused) {
      try {
        return await once(await server.address());
      } catch (again) {
        return { status: 503, data: { error: again instanceof Error ? again.message : 'Codeville Server does not answer' } };
      }
    }
    return { status: 503, data: { error: err instanceof Error && err.message !== 'fetch failed' ? err.message : 'Codeville Server does not answer' } };
  }
}

export interface Follow {
  state?: (open: boolean) => void;
  message: (data: string) => void;
  output?: (data: string) => void;
}

/** Follows the events and comes back after the server was away. Returns how to stop. */
export function follow(server: Server, on: Follow): () => void {
  let stopped = false;
  let req: http.ClientRequest | null = null;
  let timer: NodeJS.Timeout | undefined;
  let tries = 0;
  const later = (): void => {
    if (stopped) return;
    on.state?.(false);
    clearTimeout(timer);
    timer = setTimeout(() => void open(), Math.min(10_000, 500 * 2 ** Math.min(5, tries++)));
  };
  const open = async (): Promise<void> => {
    let a: Address;
    try {
      a = await server.address();
    } catch {
      return later();
    }
    if (stopped) return;
    let over = false;
    const end = (): void => {
      if (over) return;
      over = true;
      later();
    };
    req = http.get({ host: '127.0.0.1', port: a.port, path: '/stream', headers: { 'x-cv-token': a.token, 'x-cv-app': 'vscode', accept: 'text/event-stream' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return end();
      }
      tries = 0;
      on.state?.(true);
      res.setEncoding('utf8');
      let rest = '';
      res.on('data', (piece: string) => {
        rest += piece;
        for (let cut = rest.indexOf('\n\n'); cut >= 0; cut = rest.indexOf('\n\n')) {
          const block = rest.slice(0, cut);
          rest = rest.slice(cut + 2);
          let kind = 'message';
          const data: string[] = [];
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) kind = line.slice(6).trim();
            else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
          }
          if (!data.length) continue;
          if (kind === 'output') on.output?.(data.join('\n'));
          else on.message(data.join('\n'));
        }
      });
      res.on('end', end);
      res.on('close', end);
      res.on('error', end);
    });
    req.setTimeout(45_000, () => req?.destroy()); // the server sends something every 15 seconds
    req.on('error', end);
  };
  void open();
  return () => {
    stopped = true;
    clearTimeout(timer);
    req?.destroy();
  };
}
