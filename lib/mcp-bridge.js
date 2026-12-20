import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

// Model Context Protocol client for JARVIS.
//
// JARVIS had no MCP client at all, so a tool that only speaks MCP (HexStrike and
// everything like it) had nowhere to plug in. This module starts a configured
// MCP server as a child process, speaks JSON-RPC over its stdio, and exposes the
// three operations a caller needs: list the configured servers, list one
// server's tools, and call one tool. Every call lands in audit_events the same
// way the osint_lookup handler does.

const CONFIG_PATH = process.env.JARVIS_MCP_CONFIG || '/srv/jarvis/shared/mcp-servers.json';
const PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_TIMEOUT_MS = 180000;
const MIN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 600000;
const MAX_ARGUMENT_BYTES = 3000000;
const MAX_RESULT_CHARS = 200000;
const INIT_TIMEOUT_MS = 90000;

function clampTimeout(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(Math.round(ms), MIN_TIMEOUT_MS), MAX_TIMEOUT_MS);
}

export async function loadMcpConfig() {
  let raw;
  try {
    raw = await fs.readFile(CONFIG_PATH, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw Object.assign(new Error(`MCP config unreadable at ${CONFIG_PATH}: ${error.message}`), { statusCode: 500 });
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw Object.assign(new Error(`MCP config at ${CONFIG_PATH} is not valid JSON: ${error.message}`), { statusCode: 500 });
  }
  const servers = Array.isArray(parsed) ? parsed : parsed?.servers;
  if (!Array.isArray(servers)) return [];
  return servers.filter((server) => server && server.name && server.command && server.enabled !== false);
}

function findServer(servers, name) {
  const wanted = String(name || '').trim();
  const server = servers.find((candidate) => candidate.name === wanted);
  if (!server) {
    const known = servers.map((candidate) => candidate.name).join(', ') || 'none configured';
    throw Object.assign(new Error(`Unknown MCP server "${wanted}". Configured servers: ${known}`), { statusCode: 400 });
  }
  return server;
}

function renderContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content);
  const parts = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') { parts.push(String(item)); continue; }
    if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
    else if (item.type === 'image') parts.push(`[image ${item.mimeType || 'unknown'} ~${Math.round((String(item.data || '').length * 3) / 4)} bytes]`);
    else if (item.type === 'resource') parts.push(item.resource?.text || JSON.stringify(item.resource || {}));
    else parts.push(JSON.stringify(item));
  }
  return parts.join('\n');
}

class McpStdioClient {
  constructor(spec) {
    this.spec = spec;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderr = '';
  }

  async start() {
    const { command, args = [], env = {}, cwd } = this.spec;
    this.child = spawn(String(command), (Array.isArray(args) ? args : []).map(String), {
      cwd: cwd || undefined,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this.onStdout(chunk));
    this.child.stderr.on('data', (chunk) => {
      if (this.stderr.length < 20000) this.stderr += chunk;
    });
    const fail = (error) => {
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      this.pending.clear();
    };
    this.child.on('exit', (code, signal) => fail(new Error(`MCP server "${this.spec.name}" exited (code=${code} signal=${signal})${this.stderrTail()}`)));
    this.child.on('error', (error) => fail(Object.assign(new Error(`MCP server "${this.spec.name}" failed to start: ${error.message}`), { statusCode: 500 })));
  }

  stderrTail() {
    const tail = this.stderr.trim().split('\n').slice(-4).join(' | ');
    return tail ? `: ${tail.slice(0, 600)}` : '';
  }

  onStdout(chunk) {
    this.buffer += chunk;
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message && message.id !== undefined && this.pending.has(message.id)) {
        const entry = this.pending.get(message.id);
        this.pending.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) entry.reject(new Error(message.error.message || `MCP error ${message.error.code || ''}`.trim()));
        else entry.resolve(message.result);
      }
    }
    if (this.buffer.length > 5000000) this.buffer = '';
  }

  send(message) {
    if (!this.child || !this.child.stdin.writable) throw new Error(`MCP server "${this.spec.name}" stdin is closed`);
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  request(method, params, timeoutMs) {
    const id = this.nextId++;
    const timer = setTimeout(() => {
      const entry = this.pending.get(id);
      this.pending.delete(id);
      if (entry) entry.reject(new Error(`MCP ${method} timed out after ${timeoutMs}ms${this.stderrTail()}`));
    }, timeoutMs);
    const promise = new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject, timer }); });
    this.send({ jsonrpc: '2.0', id, method, params });
    return promise;
  }

  notify(method, params) {
    this.send({ jsonrpc: '2.0', method, params });
  }

  async initialize() {
    const result = await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'jarvis-control-plane', version: '1.0.0' },
    }, INIT_TIMEOUT_MS);
    this.notify('notifications/initialized', {});
    return result;
  }

  stop() {
    try { this.child?.stdin.end(); } catch { /* already closed */ }
    try { this.child?.kill('SIGTERM'); } catch { /* already gone */ }
    const child = this.child;
    const timer = setTimeout(() => { try { child?.kill('SIGKILL'); } catch { /* already gone */ } }, 3000);
    if (typeof timer.unref === 'function') timer.unref();
  }
}

async function withClient(spec, fn) {
  const client = new McpStdioClient(spec);
  await client.start();
  try {
    await client.initialize();
    return await fn(client);
  } finally {
    client.stop();
  }
}

async function recordAudit(action, entityId, detail) {
  const { query } = await import('./db.js');
  await query(
    'INSERT INTO audit_events (actor,action,entity_type,entity_id,detail) VALUES ($1,$2,$3,$4,$5)',
    ['jarvis', action, 'mcp', String(entityId).slice(0, 200), detail],
  ).catch(() => {});
}

export async function listMcpServers() {
  const servers = await loadMcpConfig();
  return servers.map((server) => ({
    name: server.name,
    description: server.description || '',
    command: path.basename(String(server.command)),
    default_timeout_ms: clampTimeout(server.timeout_ms),
    restricted_tools: Array.isArray(server.allow_tools) && server.allow_tools.length ? server.allow_tools : null,
  }));
}

export async function listMcpTools(serverName) {
  const servers = await loadMcpConfig();
  const spec = findServer(servers, serverName);
  const started = Date.now();
  const tools = await withClient(spec, async (client) => {
    const result = await client.request('tools/list', {}, clampTimeout(spec.timeout_ms));
    return Array.isArray(result?.tools) ? result.tools : [];
  });
  const allowed = Array.isArray(spec.allow_tools) && spec.allow_tools.length ? new Set(spec.allow_tools) : null;
  const visible = tools.filter((tool) => !allowed || allowed.has(tool.name));
  await recordAudit('mcp_tools.list', spec.name, { tools: visible.length, total: tools.length, duration_ms: Date.now() - started });
  return {
    server: spec.name,
    count: visible.length,
    tools: visible.map((tool) => ({ name: tool.name, description: String(tool.description || '').replace(/\s+/g, ' ').slice(0, 300) })),
  };
}

export async function callMcpTool({ server, tool, arguments: args, timeout_ms } = {}) {
  const servers = await loadMcpConfig();
  const spec = findServer(servers, server);
  const toolName = String(tool || '').trim();
  if (!toolName) throw Object.assign(new Error('tool is required'), { statusCode: 400 });
  const allowed = Array.isArray(spec.allow_tools) && spec.allow_tools.length ? new Set(spec.allow_tools) : null;
  if (allowed && !allowed.has(toolName)) {
    throw Object.assign(new Error(`tool "${toolName}" is not allowed on MCP server "${spec.name}"`), { statusCode: 403 });
  }
  const toolArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  if (JSON.stringify(toolArgs).length > MAX_ARGUMENT_BYTES) {
    throw Object.assign(new Error('MCP tool arguments exceed the size limit'), { statusCode: 400 });
  }
  const timeoutMs = clampTimeout(timeout_ms || spec.timeout_ms);
  const started = Date.now();
  let text = '';
  let isError = false;
  let failure = null;
  try {
    const result = await withClient(spec, async (client) => client.request('tools/call', { name: toolName, arguments: toolArgs }, timeoutMs));
    isError = result?.isError === true;
    text = renderContent(result?.content);
  } catch (error) {
    failure = error.message;
  }
  const duration = Date.now() - started;
  await recordAudit('mcp_call.run', `${spec.name}:${toolName}`, {
    ok: !failure && !isError,
    is_error: isError,
    duration_ms: duration,
    bytes: text.length,
    arguments: Object.keys(toolArgs).slice(0, 20),
    error: failure ? String(failure).slice(0, 500) : null,
  });
  if (failure) throw new Error(failure);
  return {
    server: spec.name,
    tool: toolName,
    is_error: isError,
    duration_ms: duration,
    content: text.slice(0, MAX_RESULT_CHARS),
    truncated: text.length > MAX_RESULT_CHARS,
  };
}
