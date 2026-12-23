import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './catalog.js';

export const SETTINGS_FILE = process.env.APOLLON_SETTINGS_FILE
  ? path.resolve(process.env.APOLLON_SETTINGS_FILE)
  : path.join(ROOT, 'data', 'settings.json');

export const MAX_SYSTEM_PROMPT = 8000;
const MAX_POPUP_TEXT = 2000;
const MAX_BUTTON_LABEL = 80;
const MAX_BUTTON_URL = 1000;

const DEFAULTS = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'shared', 'defaults.json'), 'utf8'),
);
export const DEFAULT_SYSTEM_PROMPT = String(DEFAULTS.systemPrompt ?? '').trim();
const EMPTY_POPUP = Object.freeze({
  enabled: false,
  text: '',
  image: '',
  buttonLabel: '',
  buttonUrl: '',
});

const POPUP_IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
};

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function cleanImageValue(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^\/api\/popup-image(?:\?.*)?$/.test(trimmed)) return '/api/popup-image';
  if (isHttpUrl(trimmed)) return trimmed;
  return '';
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Lecture tolérante : les réglages sont écrits uniquement par key_manager.py. */
function sanitizePopupForRead(raw) {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_POPUP };
  const buttonUrl = cleanText(raw.buttonUrl, MAX_BUTTON_URL);
  return {
    enabled: raw.enabled === true,
    text: cleanText(raw.text, MAX_POPUP_TEXT),
    image: cleanImageValue(raw.image),
    buttonLabel: cleanText(raw.buttonLabel, MAX_BUTTON_LABEL),
    buttonUrl: isHttpUrl(buttonUrl) ? buttonUrl : '',
  };
}

export function defaultSettings() {
  return {
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    popup: { ...EMPTY_POPUP },
    updatedAt: '',
  };
}

function emptyResult(error = null) {
  return { settings: defaultSettings(), error };
}

/** Retourne l'image locale du popup (popup-image.*) si elle existe. */
export function getPopupImage() {
  const dir = path.dirname(SETTINGS_FILE);
  for (const [ext, contentType] of Object.entries(POPUP_IMAGE_TYPES)) {
    const file = path.join(dir, `popup-image${ext}`);
    try {
      if (fs.statSync(file).isFile()) return { file, contentType };
    } catch {
      // Fichier absent : on essaie l'extension suivante.
    }
  }
  return null;
}

/** Relit le fichier à chaque appel : le gestionnaire Python peut le modifier à chaud. */
export function readSettings() {
  let raw;
  try {
    raw = fs.readFileSync(SETTINGS_FILE, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyResult();
    return emptyResult('Le fichier des réglages est illisible.');
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyResult('Le fichier des réglages contient un JSON invalide.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return emptyResult('Le format du fichier des réglages est inattendu.');
  }

  const systemPrompt =
    typeof parsed.systemPrompt === 'string' && parsed.systemPrompt.trim()
      ? parsed.systemPrompt.trim().slice(0, MAX_SYSTEM_PROMPT)
      : DEFAULT_SYSTEM_PROMPT;

  const popup = sanitizePopupForRead(parsed.popup);
  if (popup.image === '/api/popup-image' && !getPopupImage()) {
    // Image locale supprimée ou absente : on retombe proprement sur le texte seul.
    popup.image = '';
  }

  return {
    settings: {
      systemPrompt,
      popup,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    },
    error: null,
  };
}

/** Expose les réglages publics renvoyés par /api/status et /api/settings. */
export function publicSettings(settings) {
  return {
    ok: true,
    systemPrompt: settings.systemPrompt,
    popup: settings.popup,
    updatedAt: settings.updatedAt,
  };
}
