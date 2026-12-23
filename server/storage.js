import fs from 'node:fs';
import path from 'node:path';
import { DATA_FILE, getProvider, trimSlash } from './catalog.js';

function emptyStore() {
  return { version: 1, activeId: null, keys: [] };
}

function sanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  const provider = typeof raw.provider === 'string' ? raw.provider.trim() : '';
  if (!id || !apiKey || !provider) return null;

  const catalogEntry = getProvider(provider);
  const protocol = catalogEntry?.protocol ?? 'openai';
  const model = typeof raw.model === 'string' ? raw.model.trim() : (catalogEntry?.defaultModel ?? '');
  const baseUrl = trimSlash(raw.baseUrl || catalogEntry?.baseUrl || '');
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim()
    : (catalogEntry?.label ?? provider);
  const catalogImageModel = typeof catalogEntry?.defaultImageModel === 'string'
    ? catalogEntry.defaultImageModel.trim()
    : '';
  const rawImageModel = typeof raw.imageModel === 'string' ? raw.imageModel.trim() : '';
  const imageModel = protocol === 'anthropic' ? '' : (rawImageModel || catalogImageModel);

  return {
    id,
    name,
    provider,
    providerLabel: catalogEntry?.label ?? (typeof raw.providerLabel === 'string' ? raw.providerLabel : provider),
    protocol,
    apiKey,
    model,
    imageModel,
    baseUrl,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

/**
 * Read the store managed by key_manager.py. The file is re-read on every call
 * so a key added in the desktop app is available in the studio right away.
 */
export function readStore() {
  let raw;
  try {
    raw = fs.readFileSync(DATA_FILE, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { ...emptyStore(), error: null };
    }
    return { ...emptyStore(), error: 'Le fichier des clés est illisible.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ...emptyStore(),
      error: 'Le fichier des clés contient un JSON invalide. Relancez le gestionnaire de clés.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.keys)) {
    return {
      ...emptyStore(),
      error: 'Le format du fichier des clés est inattendu. Relancez le gestionnaire de clés.',
    };
  }

  const keys = parsed.keys.map(sanitizeEntry).filter(Boolean);
  let activeId = typeof parsed.activeId === 'string' && keys.some((key) => key.id === parsed.activeId)
    ? parsed.activeId
    : (keys[0]?.id ?? null);

  return { version: 1, activeId, keys, error: null };
}

export function maskKey(value) {
  const key = String(value ?? '');
  if (key.length <= 10) return '••••••';
  return `${key.slice(0, 3)}••••••${key.slice(-4)}`;
}

export function toPublicKey(entry, activeId) {
  return {
    id: entry.id,
    name: entry.name,
    provider: entry.provider,
    providerLabel: entry.providerLabel,
    model: entry.model,
    maskedKey: maskKey(entry.apiKey),
    imageModel: entry.imageModel || null,
    isActive: entry.id === activeId,
  };
}

export function toPublicStatus(store) {
  return {
    ok: !store.error,
    keys: store.keys.map((entry) => toPublicKey(entry, store.activeId)),
    activeKeyId: store.activeId,
    totalKeys: store.keys.length,
    storageError: store.error,
  };
}

export function describeStorePath() {
  return path.relative(process.cwd(), DATA_FILE) || DATA_FILE;
}
