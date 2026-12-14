/**
 * M8 MCP server (SPEC §11): exposes CRM assistant tools to Claude Desktop / Claude Code over stdio.
 * Auth: personal API token of a staff user (Settings → Токены MCP). Rights = rights of the token owner, read-only.
 * The server holds no data and no DB access — every call goes through the CRM HTTP API, which re-checks permissions.
 *
 * Env: CRM_URL (e.g. https://proweb-crm.onrender.com), CRM_TOKEN (pwc_...)
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const CRM_URL = (process.env.CRM_URL || 'http://localhost:3000').replace(/\/$/, '');
const CRM_TOKEN = process.env.CRM_TOKEN || '';
if (!CRM_TOKEN) {
  console.error('CRM_TOKEN is not set. Create a token in CRM → Настройки → Токены MCP.');
  process.exit(1);
}

async function crm(path: string, body?: unknown) {
  const res = await fetch(`${CRM_URL}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${CRM_TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error?.message || `CRM API error ${res.status}`);
  return data;
}

const server = new Server({ name: 'proweb-crm', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const tools = await crm('/tools');
  return {
    tools: tools.map((t: any) => ({
      name: t.name,
      description: `${t.description} (данные CRM PROWEB, только чтение, в пределах прав вашей роли)`,
      inputSchema: t.input_schema,
      annotations: { readOnlyHint: true, title: t.label },
    })),
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  try {
    const out = await crm(`/tools/${encodeURIComponent(req.params.name)}`, req.params.arguments || {});
    return { content: [{ type: 'text', text: JSON.stringify(out.result, null, 2) }], isError: !out.ok };
  } catch (e: any) {
    return { content: [{ type: 'text', text: `Ошибка: ${e.message}` }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
console.error(`[proweb-crm mcp] connected to ${CRM_URL}`);
