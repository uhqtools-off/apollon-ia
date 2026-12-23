import { isValidBaseUrl, trimSlash } from './catalog.js';

export const MODES = new Set(['explain', 'create', 'fix', 'optimize']);
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 24_000;
const MAX_TOTAL_CHARS = 180_000;
const UPSTREAM_TIMEOUT_MS = 180_000;

export class ApollonError extends Error {
  constructor(message, code = 'UPSTREAM_ERROR', status = 502) {
    super(message);
    this.name = 'ApollonError';
    this.code = code;
    this.status = status;
  }
}

const SYSTEM_BASE = `Tu es Apollon, un assistant d'ingénierie logicielle exigeant, clair et pragmatique.

Principes :
- Réponds dans la langue de l'utilisateur (français par défaut).
- Va droit au but. Structure les réponses longues avec des titres courts et des listes lisibles.
- Fournis du code complet, exécutable et idiomatique. Évite les extraits tronqués, les placeholders inutiles et les commentaires qui répètent le code.
- Place chaque bloc de code dans un bloc Markdown commençant par le langage. Quand c'est utile, ajoute un nom de fichier sur la même ligne d'ouverture, par exemple : \`\`\`tsx src/App.tsx.
- Si une information essentielle manque et empêche une réponse fiable, pose une question ciblée. Sinon, fais une hypothèse raisonnable et signale-la en une phrase.
- Explique brièvement les décisions importantes et les pièges après le code. Ne prétends jamais avoir exécuté du code ou lu des fichiers que l'utilisateur n'a pas fournis.`;

const MODE_PROMPTS = {
  explain: `Mode actuel : EXPLIQUER.
Décompose le fonctionnement du code ou du concept : idée générale, étapes clés, cas limites et pièges. Utilise un exemple minimal si cela aide. Ne refais pas tout le code sauf si l'utilisateur le demande.`,
  create: `Mode actuel : CRÉER.
Produis une solution complète, structurée et prête à l'emploi. Donne les fichiers nécessaires avec leur chemin, les commandes d'installation ou de lancement si elles sont utiles, puis une courte explication.`,
  fix: `Mode actuel : CORRIGER.
Identifie d'abord la cause racine en une ou deux phrases. Donne ensuite le correctif le plus simple possible, idéalement sous forme de diff ou de code corrigé complet si le changement est important. Termine par une courte vérification à faire.`,
  optimize: `Mode actuel : OPTIMISER.
Conserve le comportement visible. Explique les goulets d'étranglement, propose une version optimisée et précise les compromis (lisibilité, mémoire, complexité). Si l'optimisation dépend de mesures, dis quoi mesurer.`,
};

export function buildSystemPrompt(mode) {
  const key = MODES.has(mode) ? mode : 'create';
  return `${SYSTEM_BASE}\n\n${MODE_PROMPTS[key]}`;
}

export function normalizeMode(mode) {
  return MODES.has(mode) ? mode : 'create';
}

export function sanitizeMessages(input) {
  if (!Array.isArray(input)) return [];
  const cleaned = [];

  for (const item of input.slice(-MAX_MESSAGES * 2)) {
    if (!item || typeof item !== 'object') continue;
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    if (typeof item.content !== 'string') continue;
    const content = item.content.trim();
    if (!content) continue;
    cleaned.push({ role: item.role, content: content.slice(0, MAX_MESSAGE_CHARS) });
  }

  // A conversation must start with a user message.
  while (cleaned.length && cleaned[0].role !== 'user') cleaned.shift();

  // Keep the most recent exchanges when the conversation is very large.
  let total = cleaned.reduce((sum, message) => sum + message.content.length, 0);
  while (cleaned.length > 2 && total > MAX_TOTAL_CHARS) {
    const removed = cleaned.shift();
    total -= removed.content.length;
    if (cleaned[0]?.role !== 'user') cleaned.shift();
  }

  const limited = cleaned.slice(-MAX_MESSAGES);
  // The kept window must still open with a user turn for Anthropic and Gemini.
  while (limited.length && limited[0].role !== 'user') limited.shift();
  return limited;
}

function mergeByRole(messages, assistantRole) {
  const merged = [];
  for (const message of messages) {
    const role = message.role === 'assistant' ? assistantRole : 'user';
    const last = merged[merged.length - 1];
    if (last && last.role === role) {
      last.content += `\n\n${message.content}`;
    } else {
      merged.push({ role, content: message.content });
    }
  }
  return merged;
}

function resolveBaseUrl(keyEntry, provider) {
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

function extractErrorDetail(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  try {
    const data = JSON.parse(raw);
    const candidate =
      data?.error?.message ??
      data?.message ??
      data?.detail ??
      (typeof data?.error === 'string' ? data.error : '');
    if (typeof candidate === 'string') return candidate.replace(/\s+/g, ' ').slice(0, 240);
    if (Array.isArray(data?.error)) {
      const first = data.error[0];
      if (first?.message) return String(first.message).replace(/\s+/g, ' ').slice(0, 240);
    }
  } catch {
    // Not JSON: fall through to the plain text excerpt.
  }
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 200);
}

function upstreamHttpError(status, label, model, detail) {
  let message;
  if (status === 401 || status === 403) {
    message = `Clé API refusée par ${label}. Vérifiez-la dans le gestionnaire de clés.`;
  } else if (status === 404) {
    message = `Modèle « ${model} » introuvable chez ${label}. Vérifiez le nom du modèle ou l'URL de base.`;
  } else if (status === 429) {
    message = `${label} limite le débit ou le quota de cette clé. Réessayez dans un instant.`;
  } else if (status === 400 || status === 422) {
    message = `Requête refusée par ${label}${detail ? ` : ${detail}` : '.'}`;
  } else if (status === 402) {
    message = `Crédit ou abonnement insuffisant chez ${label}${detail ? ` : ${detail}` : '.'}`;
  } else if (status >= 500) {
    message = `${label} est momentanément indisponible (erreur ${status}). Réessayez bientôt.`;
  } else {
    message = `Erreur ${status} chez ${label}${detail ? ` : ${detail}` : '.'}`;
  }
  return new ApollonError(message, 'UPSTREAM_HTTP', 502);
}

export async function throwForResponse(response, label, model) {
  const text = await response.text().catch(() => '');
  throw upstreamHttpError(response.status, label, model, extractErrorDetail(text));
}

function incompleteStreamError() {
  return new ApollonError(
    "La réponse du fournisseur s'est interrompue avant la fin. Réessayez.",
    'UPSTREAM_INCOMPLETE',
    502,
  );
}

async function* sseData(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const parseEvent = (raw) => {
    const dataLines = raw
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''));
    return dataLines.length ? dataLines.join('\n') : '';
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    while (true) {
      const match = buffer.match(/\r?\n\r?\n/);
      if (!match || match.index === undefined) break;
      const rawEvent = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      const data = parseEvent(rawEvent);
      if (data) yield data;
    }
  }

  buffer += decoder.decode();
  const data = parseEvent(buffer);
  if (data) yield data;
}

function contentToText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => (typeof part === 'string' ? part : (typeof part?.text === 'string' ? part.text : '')))
      .join('');
  }
  return '';
}

export async function fetchWithTimeout(url, options, signal) {
  const timeoutSignal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  try {
    return await fetch(url, { ...options, signal: combined });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new ApollonError(
        'Le fournisseur met trop de temps à répondre. Réessayez ou choisissez un modèle plus rapide.',
        'UPSTREAM_TIMEOUT',
        504,
      );
    }
    throw new ApollonError(
      "Impossible de joindre le fournisseur. Vérifiez votre connexion internet ou l'URL de base.",
      'UPSTREAM_UNREACHABLE',
      502,
    );
  }
}

async function streamOpenAICompatible({ keyEntry, provider, model, messages, system, signal, onDelta }) {
  const base = resolveBaseUrl(keyEntry, provider);
  const headers = {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    authorization: `Bearer ${keyEntry.apiKey}`,
  };
  if (provider.id === 'openrouter') {
    headers['x-title'] = 'Apollon';
  }

  const response = await fetchWithTimeout(
    `${base}/chat/completions`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: system }, ...messages],
        stream: true,
      }),
    },
    signal,
  );

  if (!response.ok) await throwForResponse(response, provider.label, model);

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const data = await response.json().catch(() => null);
    if (data?.error) {
      throw new ApollonError(apiMessage(data.error, provider.label), 'UPSTREAM_ERROR', 502);
    }
    const text = contentToText(data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.text);
    if (text) onDelta(text);
    return;
  }

  if (!response.body) throw new ApollonError('Réponse vide du fournisseur.', 'EMPTY_UPSTREAM', 502);

  let finished = false;
  for await (const raw of sseData(response.body)) {
    if (raw === '[DONE]') {
      finished = true;
      break;
    }
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      continue;
    }
    if (event?.error) {
      throw new ApollonError(apiMessage(event.error, provider.label), 'UPSTREAM_ERROR', 502);
    }
    const choice = event?.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) finished = true;
    const delta = choice.delta ?? choice.message;
    const text = contentToText(delta?.content ?? delta?.text ?? choice.text);
    if (text) onDelta(text);
  }
  if (!finished) throw incompleteStreamError();
}

async function streamAnthropic({ keyEntry, provider, model, messages, system, signal, onDelta }) {
  const base = resolveBaseUrl(keyEntry, provider);
  const merged = mergeByRole(messages, 'assistant');
  if (!merged.length || merged[0].role !== 'user') {
    throw new ApollonError('La conversation doit commencer par un message utilisateur.', 'BAD_REQUEST', 400);
  }

  const response = await fetchWithTimeout(
    `${base}/messages`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        'x-api-key': keyEntry.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 8192,
        system,
        messages: merged,
        stream: true,
      }),
    },
    signal,
  );

  if (!response.ok) await throwForResponse(response, provider.label, model);

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const data = await response.json().catch(() => null);
    if (data?.type === 'error' || data?.error) {
      throw new ApollonError(apiMessage(data.error ?? data, provider.label), 'UPSTREAM_ERROR', 502);
    }
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const text = blocks
      .filter((block) => block?.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('');
    if (text) onDelta(text);
    return;
  }

  if (!response.body) throw new ApollonError('Réponse vide du fournisseur.', 'EMPTY_UPSTREAM', 502);

  let finished = false;
  for await (const raw of sseData(response.body)) {
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      continue;
    }
    if (event?.type === 'error' || event?.error) {
      throw new ApollonError(apiMessage(event.error ?? event, provider.label), 'UPSTREAM_ERROR', 502);
    }
    if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
      if (typeof event.delta.text === 'string' && event.delta.text) onDelta(event.delta.text);
    }
    if (event?.type === 'message_delta' && event.delta?.stop_reason) finished = true;
    if (event?.type === 'message_stop') {
      finished = true;
      break;
    }
  }
  if (!finished) throw incompleteStreamError();
}

function geminiTextFromCandidate(candidate) {
  const parts = candidate?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part) => part && part.thought !== true && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
}

function handleGeminiPayload(payload, provider, onDelta) {
  const chunks = Array.isArray(payload) ? payload : [payload];
  let finished = false;
  for (const chunk of chunks) {
    if (chunk?.error) {
      throw new ApollonError(apiMessage(chunk.error, provider.label), 'UPSTREAM_ERROR', 502);
    }
    const candidate = chunk?.candidates?.[0];
    if (chunk?.promptFeedback?.blockReason) {
      throw new ApollonError(
        `Le fournisseur a bloqué la requête (${chunk.promptFeedback.blockReason}). Reformulez votre demande.`,
        'UPSTREAM_BLOCKED',
        502,
      );
    }
    if (candidate?.finishReason) finished = true;
    const text = geminiTextFromCandidate(candidate);
    if (text) onDelta(text);
  }
  return finished;
}

async function streamGemini({ keyEntry, provider, model, messages, system, signal, onDelta }) {
  const base = resolveBaseUrl(keyEntry, provider);
  const cleanModel = model.replace(/^models\//, '');
  const merged = mergeByRole(messages, 'model').map((message) => ({
    role: message.role,
    parts: [{ text: message.content }],
  }));
  if (!merged.length || merged[0].role !== 'user') {
    throw new ApollonError('La conversation doit commencer par un message utilisateur.', 'BAD_REQUEST', 400);
  }

  const url = `${base}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        'x-goog-api-key': keyEntry.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: merged,
      }),
    },
    signal,
  );

  if (!response.ok) await throwForResponse(response, provider.label, model);

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const data = await response.json().catch(() => null);
    handleGeminiPayload(data, provider, onDelta);
    return;
  }

  if (!response.body) throw new ApollonError('Réponse vide du fournisseur.', 'EMPTY_UPSTREAM', 502);

  let finished = false;
  for await (const raw of sseData(response.body)) {
    if (raw === '[DONE]') break;
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      continue;
    }
    finished = handleGeminiPayload(event, provider, onDelta) || finished;
  }
  if (!finished) throw incompleteStreamError();
}

export function apiMessage(error, label) {
  const candidate =
    typeof error === 'string'
      ? error
      : (error?.message ?? error?.metadata?.raw ?? error?.error?.message ?? '');
  const text = String(candidate || '').replace(/\s+/g, ' ').slice(0, 240);
  return text
    ? `${label} a renvoyé une erreur : ${text}`
    : `${label} a renvoyé une erreur inattendue.`;
}

export async function streamCompletion({ keyEntry, provider, messages, mode, systemPrompt, signal, onDelta }) {
  const model = String(keyEntry.model ?? '').trim();
  if (!model) {
    throw new ApollonError(
      'Aucun modèle choisi pour cette clé. Renseignez-le dans le gestionnaire de clés.',
      'BAD_CONFIG',
      400,
    );
  }
  if (!keyEntry.apiKey) {
    throw new ApollonError('Clé API manquante.', 'BAD_CONFIG', 400);
  }

  const system =
    typeof systemPrompt === 'string' && systemPrompt.trim()
      ? systemPrompt.trim()
      : buildSystemPrompt(normalizeMode(mode));
  const protocol = provider?.protocol ?? 'openai';
  const context = { keyEntry, provider, model, messages, system, signal, onDelta };

  if (protocol === 'anthropic') return streamAnthropic(context);
  if (protocol === 'gemini') return streamGemini(context);
  return streamOpenAICompatible(context);
}

export function normalizeUpstreamError(error) {
  if (error instanceof ApollonError) return error;
  if (error?.name === 'AbortError') {
    return new ApollonError('Requête interrompue.', 'ABORTED', 499);
  }
  return new ApollonError(
    "La connexion avec le fournisseur s'est interrompue avant la fin de la réponse. Réessayez.",
    'UPSTREAM_INTERRUPTED',
    502,
  );
}
