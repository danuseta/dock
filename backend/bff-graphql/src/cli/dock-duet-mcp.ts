import readline from 'node:readline';
import { MAX_RESULT_CHARS, type McpResult, type McpTool } from '../integrations/duet-mcp';

export interface DuetMcpBackend {
  tools(): Promise<McpTool[]>;
  call(name: string, args: unknown): Promise<McpResult>;
}

interface RpcMessage { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }

const PROTOCOL = '2024-11-05';
const TIMEOUT_MS = 20_000;

export function httpBackend(baseUrl: string, token: string, fetcher: typeof fetch = fetch): DuetMcpBackend {
  const root = `${baseUrl.replace(/\/+$/, '').replace(/\/ingest(\/.*)?$/, '')}/ingest/duet-mcp`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  return {
    tools: async () => {
      const response = await fetcher(`${root}/tools`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`DOCK answered ${response.status}`);
      const body = await response.json() as { tools?: McpTool[] };
      return Array.isArray(body.tools) ? body.tools : [];
    },
    call: async (name, args) => {
      const response = await fetcher(`${root}/call`, { method: 'POST', headers, body: JSON.stringify({ name, arguments: args }), signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) return { text: `DOCK answered ${response.status}`, isError: true };
      const body = await response.json() as Partial<McpResult>;
      return { text: String(body.text ?? '').slice(0, MAX_RESULT_CHARS), isError: body.isError === true };
    },
  };
}

export function createMcpServer(backend: DuetMcpBackend) {
  const reply = (id: RpcMessage['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });
  const fail = (id: RpcMessage['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  return async function handle(message: RpcMessage): Promise<object | null> {
    if (message.id === undefined || message.id === null) return null;
    switch (message.method) {
      case 'initialize':
        return reply(message.id, { protocolVersion: typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'dock-duet', version: '1.0.0' } });
      case 'ping':
        return reply(message.id, {});
      case 'tools/list':
        return reply(message.id, { tools: await backend.tools().catch(() => []) });
      case 'tools/call': {
        const name = typeof message.params?.name === 'string' ? message.params.name : '';
        const result = await backend.call(name, message.params?.arguments).catch(() => ({ text: 'DOCK could not be reached', isError: true }));
        return reply(message.id, { content: [{ type: 'text', text: result.text }], isError: result.isError });
      }
      default:
        return fail(message.id, -32601, 'Method not found');
    }
  };
}

function main() {
  const url = process.env.DOCK_INGEST_URL || '';
  const token = process.env.DOCK_INGEST_TOKEN || '';
  if (!url || !token) {
    process.stderr.write('DOCK_INGEST_URL and DOCK_INGEST_TOKEN are required\n');
    process.exitCode = 1;
    return;
  }
  const handle = createMcpServer(httpBackend(url, token));
  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    let message: RpcMessage;
    try {
      message = JSON.parse(line) as RpcMessage;
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
      return;
    }
    void handle(message).then((answer) => {
      if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
    });
  });
}

if (require.main === module) main();
