import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(__dirname, '..');
export const DIST_DIR = path.join(ROOT, 'dist');
export const DATA_FILE = process.env.APOLLON_KEYS_FILE
  ? path.resolve(process.env.APOLLON_KEYS_FILE)
  : path.join(ROOT, 'data', 'api-keys.json');

let catalogCache = null;

export function loadCatalog() {
  if (catalogCache) return catalogCache;
  const raw = fs.readFileSync(path.join(ROOT, 'shared', 'providers.json'), 'utf8');
  const parsed = JSON.parse(raw);
  catalogCache = Array.isArray(parsed?.providers) ? parsed.providers : [];
  return catalogCache;
}

export function getProviders() {
  return loadCatalog();
}

export function getProvider(id) {
  return loadCatalog().find((provider) => provider.id === id) ?? null;
}

export function trimSlash(value) {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

export function isValidBaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
