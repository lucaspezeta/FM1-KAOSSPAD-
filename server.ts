import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_PROXY_HOSTS = new Set([
  'joakimeriksson.github.io',
  'raw.githubusercontent.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'thefirmwarehub.com',
  'www.thefirmwarehub.com',
  'fm1-editor.com',
  'hugelton.github.io',
  'chancethemaker.github.io',
  'charlesvestal.github.io',
  'superxor.github.io',
  'abektes.github.io',
  'kagaimiq.github.io',
]);

interface CachedAsset {
  body: Buffer;
  contentType: string;
  cachedAt: number;
}

const assetCache = new Map<string, CachedAsset>();
const CACHE_TTL_MS = 1000 * 60 * 30;
const MAX_CACHE_ENTRIES = 64;

function isAllowedUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (ALLOWED_PROXY_HOSTS.has(parsed.hostname)) return parsed;
    if (parsed.hostname.endsWith('.github.io') || parsed.hostname.endsWith('.githubusercontent.com')) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function createServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/fm1-proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const target = isAllowedUrl(rawUrl);
    if (!target) {
      res.status(400).json({ error: 'Invalid or disallowed firmware asset URL' });
      return;
    }

    const cacheKey = target.href;
    const hit = assetCache.get(cacheKey);
    if (hit && Date.now() - hit.cachedAt < CACHE_TTL_MS) {
      res.setHeader('Content-Type', hit.contentType);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(hit.body);
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const upstream = await fetch(target.href, {
        signal: controller.signal,
        headers: { 'User-Agent': 'KAOSS-FM1-Studio/1.0' },
      });
      clearTimeout(timer);

      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Upstream HTTP ${upstream.status}` });
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';

      if (buf.byteLength <= 8 * 1024 * 1024) {
        if (assetCache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = assetCache.keys().next().value;
          if (oldestKey) assetCache.delete(oldestKey);
        }
        assetCache.set(cacheKey, { body: buf, contentType, cachedAt: Date.now() });
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(buf);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Proxy fetch failed';
      res.status(502).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(__dirname, 'dist', 'index.html'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`KAOSS-FM1 Studio server running on http://0.0.0.0:${port}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
