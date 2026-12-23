import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_FILE, DIST_DIR, ROOT, getProvider, getProviders } from './catalog.js';
import { readStore, toPublicStatus } from './storage.js';
import {
  MAX_SYSTEM_PROMPT,
  getPopupImage,
  publicSettings,
  readSettings,
} from './settings.js';
import { generateImage } from './images.js';
import {
  normalizeMode,
  normalizeUpstreamError,
  sanitizeMessages,
  streamCompletion,
} from './upstream.js';

const app = express();
const PORT = Number(process.env.PORT) || 8788;
const HOST = '127.0.0.1';
const MAX_IMAGE_PROMPT = 4000;

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'apollon', time: new Date().toISOString() });
});

app.get('/api/status', (_req, res) => {
  const store = readStore();
  const { settings, error: settingsError } = readSettings();
  res.set('cache-control', 'no-store');
  res.json({
    ...toPublicStatus(store),
    systemPrompt: settings.systemPrompt,
    popup: settings.popup,
    settingsUpdatedAt: settings.updatedAt,
    settingsError,
  });
});

app.get('/api/settings', (_req, res) => {
  const { settings, error } = readSettings();
  res.set('cache-control', 'no-store');
  res.json({ ...publicSettings(settings), ok: !error, error });
});

app.get('/api/popup-image', (_req, res) => {
  const image = getPopupImage();
  if (!image) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Aucune image de popup.' } });
    return;
  }
  try {
    const data = fs.readFileSync(image.file);
    res.set('cache-control', 'no-store');
    res.type(image.contentType);
    res.send(data);
  } catch {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Aucune image de popup.' } });
  }
});

app.get('/api/providers', (_req, res) => {
  res.json({
    providers: getProviders().map((provider) => ({
      id: provider.id,
      label: provider.label,
      protocol: provider.protocol,
      defaultModel: provider.defaultModel,
      models: provider.models,
      defaultImageModel: provider.defaultImageModel ?? '',
      imageModels: provider.imageModels ?? [],
      tagline: provider.tagline,
    })),
  });
});

function selectImageKey(store, requestedKeyId) {
  const supportsImages = (entry) =>
    Boolean(entry) &&
    (entry.protocol ?? 'openai') !== 'anthropic' &&
    Boolean(entry.imageModel);

  let requested = null;
  if (requestedKeyId) {
    requested = store.keys.find((key) => key.id === requestedKeyId) ?? null;
    if (!requested) return { error: 'KEY_NOT_FOUND' };
  }

  if (supportsImages(requested)) return { entry: requested };

  const active = store.keys.find((key) => key.id === store.activeId) ?? store.keys[0] ?? null;
  if (supportsImages(active)) return { entry: active };

  const fallback = store.keys.find((key) => supportsImages(key)) ?? null;
  if (fallback) return { entry: fallback };

  return { entry: null, target: requested ?? active };
}

app.post('/api/image', async (req, res) => {
  const body = req.body ?? {};
  const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const requestedKeyId = typeof body.keyId === 'string' ? body.keyId : null;

  if (!rawPrompt) {
    res.status(400).json({
      error: { code: 'BAD_REQUEST', message: "Décrivez l'image à générer." },
    });
    return;
  }
  if (rawPrompt.length > MAX_IMAGE_PROMPT) {
    res.status(400).json({
      error: {
        code: 'BAD_REQUEST',
        message: `La description de l'image est trop longue (${MAX_IMAGE_PROMPT} caractères maximum).`,
      },
    });
    return;
  }

  const store = readStore();
  if (store.error) {
    res.status(409).json({ error: { code: 'STORE_ERROR', message: store.error } });
    return;
  }

  if (!store.keys.length) {
    res.status(409).json({
      error: {
        code: 'NO_KEY',
        message:
          "Aucune clé API active. Lancez le gestionnaire de clés avec « python key_manager.py » pour en ajouter une.",
      },
    });
    return;
  }

  const selection = selectImageKey(store, requestedKeyId);
  if (selection.error === 'KEY_NOT_FOUND') {
    res.status(404).json({
      error: {
        code: 'KEY_NOT_FOUND',
        message: "Cette clé n'existe plus. Choisissez-en une autre ou actualisez la liste.",
      },
    });
    return;
  }
  if (!selection.entry) {
    const target = selection.target;
    const label = target?.providerLabel || target?.provider || 'Ce fournisseur';
    const reason = !target
      ? ''
      : target.provider === 'anthropic'
        ? "Anthropic ne génère pas d'images."
        : `${label} n'a pas de modèle d'image configuré.`;
    res.status(400).json({
      error: {
        code: 'IMAGE_UNSUPPORTED',
        message: `${reason ? `${reason} ` : ''}Ajoutez une clé OpenAI, Gemini ou OpenRouter dans le gestionnaire de clés, ou renseignez un modèle d'image pour une clé compatible OpenAI.`,
      },
    });
    return;
  }

  const entry = selection.entry;
  const provider = getProvider(entry.provider) ?? {
    id: entry.provider,
    label: entry.providerLabel || entry.provider || 'Fournisseur',
    protocol: entry.protocol || 'openai',
    baseUrl: entry.baseUrl,
  };

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const result = await generateImage({
      keyEntry: entry,
      provider,
      model: entry.imageModel,
      prompt: rawPrompt,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    res.json({
      ok: true,
      image: {
        dataUrl: result.dataUrl,
        mediaType: result.mediaType,
        prompt: rawPrompt,
        provider: provider.label,
        model: entry.imageModel,
        keyName: entry.name,
      },
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    const normalized = normalizeUpstreamError(error);
    const status = normalized.status && normalized.status < 500 ? normalized.status : 502;
    res.status(status).json({
      error: { code: normalized.code, message: normalized.message },
    });
  }
});

app.post('/api/chat', async (req, res) => {
  const body = req.body ?? {};
  const messages = sanitizeMessages(body.messages);
  const mode = normalizeMode(body.mode);
  const requestedKeyId = typeof body.keyId === 'string' ? body.keyId : null;

  if (!messages.length) {
    res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'Ajoutez au moins un message pour continuer.' },
    });
    return;
  }
  if (messages[messages.length - 1].role !== 'user') {
    res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'Le dernier message doit venir de vous.' },
    });
    return;
  }

  const { settings } = readSettings();
  let systemPrompt = settings.systemPrompt;
  if (typeof body.systemPrompt === 'string' && body.systemPrompt.trim()) {
    if (body.systemPrompt.length > MAX_SYSTEM_PROMPT) {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: `Le prompt système est trop long (${MAX_SYSTEM_PROMPT} caractères maximum).`,
        },
      });
      return;
    }
    systemPrompt = body.systemPrompt.trim();
  }

  const store = readStore();
  if (store.error) {
    res.status(409).json({ error: { code: 'STORE_ERROR', message: store.error } });
    return;
  }

  let entry;
  if (requestedKeyId) {
    entry = store.keys.find((key) => key.id === requestedKeyId);
    if (!entry) {
      res.status(404).json({
        error: {
          code: 'KEY_NOT_FOUND',
          message: "Cette clé n'existe plus. Choisissez-en une autre ou actualisez la liste.",
        },
      });
      return;
    }
  } else {
    entry = store.keys.find((key) => key.id === store.activeId) ?? store.keys[0];
  }

  if (!entry) {
    res.status(409).json({
      error: {
        code: 'NO_KEY',
        message:
          "Aucune clé API active. Lancez le gestionnaire de clés avec « python key_manager.py » pour en ajouter une.",
      },
    });
    return;
  }

  const provider = getProvider(entry.provider) ?? {
    id: entry.provider,
    label: entry.providerLabel || entry.provider || 'Fournisseur',
    protocol: 'openai',
    baseUrl: entry.baseUrl,
  };

  res.status(200);
  res.set({
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.flushHeaders?.();

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const send = (payload) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  send({
    type: 'meta',
    provider: provider.label,
    model: entry.model,
    keyName: entry.name,
  });

  let sentChars = 0;

  try {
    await streamCompletion({
      keyEntry: entry,
      provider,
      messages,
      mode,
      systemPrompt,
      signal: controller.signal,
      onDelta: (text) => {
        if (!text) return;
        sentChars += text.length;
        send({ type: 'delta', text });
      },
    });

    if (controller.signal.aborted) return;
    if (sentChars === 0) {
      send({
        type: 'error',
        code: 'EMPTY_RESPONSE',
        message: 'Le modèle a renvoyé une réponse vide. Réessayez ou changez de modèle.',
      });
    } else {
      send({ type: 'done' });
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    const normalized = normalizeUpstreamError(error);
    send({ type: 'error', code: normalized.code, message: normalized.message });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route API introuvable.' } });
});

const indexFile = path.join(DIST_DIR, 'index.html');
if (fs.existsSync(indexFile)) {
  app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      res.sendFile(indexFile);
      return;
    }
    next();
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .type('text/plain; charset=utf-8')
      .send(
        'API Apollon active. Lancez le site avec « npm run dev » puis ouvrez http://127.0.0.1:5180.',
      );
  });
}

app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'BAD_JSON', message: 'Corps de requête JSON invalide.' } });
    return;
  }
  if (error?.type === 'entity.too.large') {
    res.status(413).json({
      error: { code: 'TOO_LARGE', message: 'Le message est trop volumineux. Raccourcissez votre demande.' },
    });
    return;
  }
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Erreur interne du serveur.' } });
});

app.listen(PORT, HOST, () => {
  const keyFile = path.relative(ROOT, DATA_FILE).replaceAll('\\', '/');
  console.log(`[apollon] API prête sur http://${HOST}:${PORT} (clés : ${keyFile})`);
});
