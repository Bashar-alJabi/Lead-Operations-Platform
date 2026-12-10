import net from 'node:net';

export const developmentDatabasePort = 5432;
const previewDefault = 55432;
const fallbackPorts = Array.from({length: 32}, (_, offset) => 55550 + offset);
const reservedByPlatform = new Set([developmentDatabasePort, 3000, 3300, 3310, 4100, 5173, 5174]);

export function parsePreviewPort(value) {
  if (!/^\d{1,5}$/.test(String(value))) throw new Error('LOP_PREVIEW_DB_PORT must be a numeric TCP port.');
  const port = Number(value);
  if (port < 1024 || port > 65535 || reservedByPlatform.has(port)) {
    throw new Error('LOP_PREVIEW_DB_PORT must be an unreserved TCP port between 1024 and 65535.');
  }
  return port;
}

export function canBindLoopback(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', error => {
      if (['EADDRINUSE', 'EACCES', 'EPERM'].includes(error.code)) resolve(false);
      else reject(error);
    });
    server.listen({host: '127.0.0.1', port, exclusive: true}, () => server.close(() => resolve(true)));
  });
}

export async function selectPreviewPort({override, configured, bound, running, available = canBindLoopback}) {
  if (override !== undefined) {
    const port = parsePreviewPort(override);
    if (running && bound === port || await available(port)) return port;
    throw new Error(`The requested Preview database port ${port} is excluded or occupied. Choose another LOP_PREVIEW_DB_PORT.`);
  }
  if (running && bound) return parsePreviewPort(bound);
  const candidates = new Set([bound, configured, previewDefault, ...fallbackPorts]);
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue;
    const port = parsePreviewPort(candidate);
    if (await available(port)) return port;
  }
  throw new Error('No default Preview database port is available. Set LOP_PREVIEW_DB_PORT to a free port.');
}

export function scopedDatabaseUrl(value, preview, port) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid local database URL.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
      url.pathname !== (preview ? '/lead_operations_preview' : '/lead_operations') ||
      url.username !== (preview ? 'preview_user' : 'lead_operations') || url.search || url.hash) {
    throw new Error('Database settings point outside the selected local environment.');
  }
  const configured = preview ? parsePreviewPort(url.port) : Number(url.port);
  if (!preview && (configured !== developmentDatabasePort || port !== developmentDatabasePort)) {
    throw new Error('Database settings point outside the selected local environment.');
  }
  url.port = String(preview ? parsePreviewPort(port ?? configured) : developmentDatabasePort);
  return url;
}
