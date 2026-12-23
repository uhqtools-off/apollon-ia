import { isValidBaseUrl, trimSlash } from './catalog.js';
import { ApollonError, apiMessage, fetchWithTimeout, throwForResponse } from './upstream.js';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

function resolveBase(keyEntry, provider) {
  const base = trimSlash(keyEntry.baseUrl || provider.baseUrl);
  if (!base) {
    throw new ApollonError(
      "URL de base manquante. Renseignez-la dans le gestionnaire de clés.",
      'BAD_CONFIG',
      400,
    );
  }
  if (!isValidBaseUrl(base)) {
    throw new ApollonError(
      "L'URL de base est invalide. Elle doit commencer par http:// ou https://.",
      'BAD_CONFIG',
      400,
    );
  }
  return base;
}

function mimeFromHint(hint) {
  const value = String(hint ?? '').toLowerCase().split(';')[0].trim();
  if (!/^image\/[a-z0-9.+-]+$/.test(value)) return '';
  return value === 'image/jpg' ? 'image/jpeg' : value;
}

function detectMime(bytes, hint) {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(4, 8).toString('ascii') === 'ftyp' &&
    bytes.subarray(8, 12).toString('ascii') === 'avif'
  ) {
    return 'image/avif';
  }
  return mimeFromHint(hint) || 'image/png';
}

function toImageResult(buffer, hint) {
  if (!buffer || buffer.length === 0) {
    throw new ApollonError(
      "Le modèle n'a pas renvoyé d'image. Reformulez la description ou changez de modèle d'image.",
      'IMAGE_EMPTY',
      502,
    );
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new ApollonError(
      "L'image générée est trop volumineuse pour être affichée.",
      'IMAGE_TOO_LARGE',
      502,
    );
  }
  const mediaType = detectMime(buffer, hint);
  return { dataUrl: `data:${mediaType};base64,${buffer.toString('base64')}`, mediaType };
}

function bufferFromBase64(value) {
  const raw = String(value ?? '').trim();
  const payload = /^data:[^;,]+;base64,/i.test(raw) ? raw.replace(/^data:[^;,]+;base64,/i, '') : raw;
  return Buffer.from(payload, 'base64');
}

async function fetchImageUrl(url, signal) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new ApollonError("L'adresse de l'image générée est invalide.", 'IMAGE_FETCH_FAILED', 502);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApollonError("L'adresse de l'image générée est invalide.", 'IMAGE_FETCH_FAILED', 502);
  }
  const response = await fetchWithTimeout(
    parsed.toString(),
    { headers: { accept: 'image/*' } },
    signal,
  );
  if (!response.ok) {
    throw new ApollonError(
      `Impossible de récupérer l'image générée (réponse ${response.status}).`,
      'IMAGE_FETCH_FAILED',
      502,
    );
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return toImageResult(buffer, response.headers.get('content-type'));
}

async function imageFromItemList(payload, provider, signal) {
  const items = Array.isArray(payload?.data) ? payload.data : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const hint = item.media_type ?? item.mime_type ?? item.content_type ?? '';
    if (typeof item.b64_json === 'string' && item.b64_json.trim()) {
      return toImageResult(bufferFromBase64(item.b64_json), hint);
    }
    if (typeof item.url === 'string' && item.url.trim()) {
      return fetchImageUrl(item.url.trim(), signal);
    }
  }
  throw new ApollonError(
    `${provider.label} n'a pas renvoyé d'image. Reformulez la description ou changez de modèle d'image.`,
    'IMAGE_EMPTY',
    502,
  );
}

async function generateOpenAIStyleImage({ keyEntry, provider, model, prompt, signal, openrouter }) {
  const base = resolveBase(keyEntry, provider);
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json',
    authorization: `Bearer ${keyEntry.apiKey}`,
  };
  if (openrouter) headers['x-title'] = 'Apollon';

  const endpoint = openrouter ? `${base}/images` : `${base}/images/generations`;
  const response = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, prompt }),
    },
    signal,
  );
  if (!response.ok) await throwForResponse(response, provider.label, model);

  const payload = await response.json().catch(() => null);
  if (!payload) {
    throw new ApollonError(
      `${provider.label} a renvoyé une réponse illisible pour l'image.`,
      'IMAGE_BAD_RESPONSE',
      502,
    );
  }
  if (payload.error) {
    throw new ApollonError(apiMessage(payload.error, provider.label), 'UPSTREAM_ERROR', 502);
  }
  return imageFromItemList(payload, provider, signal);
}

async function generateGeminiImage({ keyEntry, provider, model, prompt, signal }) {
  const base = resolveBase(keyEntry, provider);
  const cleanModel = model.replace(/^models\//, '');
  const response = await fetchWithTimeout(
    `${base}/models/${encodeURIComponent(cleanModel)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-goog-api-key': keyEntry.apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
      }),
    },
    signal,
  );
  if (!response.ok) await throwForResponse(response, provider.label, model);

  const payload = await response.json().catch(() => null);
  if (!payload) {
    throw new ApollonError(
      `${provider.label} a renvoyé une réponse illisible pour l'image.`,
      'IMAGE_BAD_RESPONSE',
      502,
    );
  }
  if (payload.error) {
    throw new ApollonError(apiMessage(payload.error, provider.label), 'UPSTREAM_ERROR', 502);
  }
  if (payload.promptFeedback?.blockReason) {
    throw new ApollonError(
      `Le fournisseur a bloqué la demande d'image (${payload.promptFeedback.blockReason}). Reformulez la description.`,
      'UPSTREAM_BLOCKED',
      502,
    );
  }

  const candidate = payload.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const textParts = [];
  for (const part of parts) {
    if (!part || part.thought === true) continue;
    const inline = part.inlineData ?? part.inline_data;
    if (inline && typeof inline.data === 'string' && inline.data) {
      return toImageResult(bufferFromBase64(inline.data), inline.mimeType ?? inline.mime_type ?? '');
    }
    if (typeof part.text === 'string' && part.text.trim()) textParts.push(part.text.trim());
  }

  const finishReason = String(candidate?.finishReason ?? '');
  if (/SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/i.test(finishReason)) {
    throw new ApollonError(
      "Le fournisseur a bloqué la génération de l'image. Reformulez la description.",
      'UPSTREAM_BLOCKED',
      502,
    );
  }
  const detail = textParts.join(' ').replace(/\s+/g, ' ').slice(0, 200);
  throw new ApollonError(
    detail
      ? `Le modèle n'a pas renvoyé d'image : ${detail}`
      : "Le modèle n'a pas renvoyé d'image. Reformulez la description ou changez de modèle d'image.",
    'IMAGE_EMPTY',
    502,
  );
}

export async function generateImage({ keyEntry, provider, model, prompt, signal }) {
  const imageModel = String(model ?? '').trim();
  if (!imageModel) {
    throw new ApollonError(
      "Aucun modèle d'image n'est configuré pour cette clé. Renseignez-le dans le gestionnaire de clés.",
      'IMAGE_UNSUPPORTED',
      400,
    );
  }
  if (!keyEntry.apiKey) {
    throw new ApollonError('Clé API manquante.', 'BAD_CONFIG', 400);
  }

  const protocol = provider?.protocol ?? 'openai';
  if (protocol === 'anthropic') {
    throw new ApollonError(
      "Anthropic ne génère pas d'images. Ajoutez une clé OpenAI, Gemini ou OpenRouter dans le gestionnaire de clés.",
      'IMAGE_UNSUPPORTED',
      400,
    );
  }
  if (protocol === 'gemini') {
    return generateGeminiImage({ keyEntry, provider, model: imageModel, prompt, signal });
  }
  return generateOpenAIStyleImage({
    keyEntry,
    provider,
    model: imageModel,
    prompt,
    signal,
    openrouter: provider.id === 'openrouter',
  });
}
