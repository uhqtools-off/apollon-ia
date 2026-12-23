export type Role = 'user' | 'assistant';
export type ChatMode = 'explain' | 'create' | 'fix' | 'optimize';

export type ChatRoleMessage = {
  role: Role;
  content: string;
};

export type ApiKeyPublic = {
  id: string;
  name: string;
  provider: string;
  providerLabel: string;
  model: string;
  imageModel?: string | null;
  maskedKey: string;
  isActive: boolean;
};

export type PopupSettings = {
  enabled: boolean;
  text: string;
  image: string;
  buttonLabel: string;
  buttonUrl: string;
};

export const EMPTY_POPUP: PopupSettings = {
  enabled: false,
  text: '',
  image: '',
  buttonLabel: '',
  buttonUrl: '',
};

export type ApiStatus = {
  ok: boolean;
  keys: ApiKeyPublic[];
  activeKeyId: string | null;
  totalKeys: number;
  storageError: string | null;
  systemPrompt: string;
  popup: PopupSettings;
  settingsUpdatedAt: string;
  settingsError: string | null;
};

export type ChatMeta = {
  provider: string;
  model: string;
  keyName?: string;
};

export type ImageResult = {
  dataUrl: string;
  mediaType: string;
  prompt: string;
  provider: string;
  model: string;
  keyName?: string;
};

export class ApiError extends Error {
  code: string;
  status: number;

  constructor(message: string, code = 'ERROR', status = 0) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

async function readError(response: Response, fallback: string): Promise<ApiError> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Réponse non JSON (proxy arrêté, page d'erreur, etc.).
  }
  const error = (payload as { error?: { message?: unknown; code?: unknown } } | null)?.error;
  const message = typeof error?.message === 'string' && error.message.trim()
    ? error.message
    : fallback;
  const code = typeof error?.code === 'string' ? error.code : 'ERROR';
  return new ApiError(message, code, response.status);
}

function normalizePopup(raw: unknown): PopupSettings {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_POPUP };
  const value = raw as Partial<Record<keyof PopupSettings, unknown>>;
  return {
    enabled: value.enabled === true,
    text: typeof value.text === 'string' ? value.text : '',
    image: typeof value.image === 'string' ? value.image : '',
    buttonLabel: typeof value.buttonLabel === 'string' ? value.buttonLabel : '',
    buttonUrl: typeof value.buttonUrl === 'string' ? value.buttonUrl : '',
  };
}

type ParsedSettings = {
  ok: boolean;
  systemPrompt: string;
  popup: PopupSettings;
  updatedAt: string;
};

function parseSettingsPayload(data: unknown, fallbackPrompt = ''): ParsedSettings {
  const raw = (data ?? {}) as Partial<Record<keyof ParsedSettings, unknown>>;
  return {
    ok: raw.ok !== false,
    systemPrompt: typeof raw.systemPrompt === 'string' ? raw.systemPrompt : fallbackPrompt,
    popup: normalizePopup(raw.popup),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

export async function fetchStatus(signal?: AbortSignal): Promise<ApiStatus> {
  let response: Response;
  try {
    response = await fetch('/api/status', {
      method: 'GET',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal,
    });
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw error;
    throw new ApiError(
      "Le serveur local ne répond pas. Lancez « npm run dev » puis rechargez la page.",
      'NETWORK',
      0,
    );
  }

  if (!response.ok) {
    throw await readError(
      response,
      "Le serveur local ne répond pas. Lancez « npm run dev » puis rechargez la page.",
    );
  }

  const data = (await response.json()) as Partial<ApiStatus>;
  const settings = parseSettingsPayload(data);
  return {
    ok: Boolean(data.ok),
    keys: Array.isArray(data.keys) ? data.keys : [],
    activeKeyId: typeof data.activeKeyId === 'string' ? data.activeKeyId : null,
    totalKeys: typeof data.totalKeys === 'number' ? data.totalKeys : 0,
    storageError: typeof data.storageError === 'string' ? data.storageError : null,
    systemPrompt: settings.systemPrompt,
    popup: settings.popup,
    settingsUpdatedAt: typeof data.settingsUpdatedAt === 'string' ? data.settingsUpdatedAt : '',
    settingsError: typeof data.settingsError === 'string' ? data.settingsError : null,
  };
}

export type StreamHandlers = {
  onMeta?: (meta: ChatMeta) => void;
  onDelta: (text: string) => void;
};

export async function streamChat(
  input: { keyId?: string; messages: ChatRoleMessage[]; mode: ChatMode; systemPrompt?: string },
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify(input),
      signal,
    });
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw error;
    throw new ApiError(
      "Impossible de joindre le serveur local. Vérifiez qu'il est lancé avec « npm run dev ».",
      'NETWORK',
    );
  }

  if (!response.ok) {
    throw await readError(response, "Le serveur n'a pas pu traiter la demande.");
  }
  if (!response.body) {
    throw new ApiError('Votre navigateur ne peut pas lire la réponse en continu.', 'STREAM');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const handleEvent = (rawEvent: string): void => {
    const data = rawEvent
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) return;

    let event: Record<string, unknown>;
    try {
      event = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }

    switch (event.type) {
      case 'meta':
        handlers.onMeta?.({
          provider: String(event.provider ?? 'Fournisseur'),
          model: String(event.model ?? ''),
          keyName: typeof event.keyName === 'string' ? event.keyName : undefined,
        });
        break;
      case 'delta':
        if (typeof event.text === 'string' && event.text) handlers.onDelta(event.text);
        break;
      case 'error':
        throw new ApiError(
          typeof event.message === 'string' && event.message
            ? event.message
            : 'Le fournisseur a renvoyé une erreur.',
          typeof event.code === 'string' ? event.code : 'UPSTREAM_ERROR',
        );
      case 'done':
        break;
      default:
        break;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      while (true) {
        const match = buffer.match(/\r?\n\r?\n/);
        if (!match || match.index === undefined) break;
        const rawEvent = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        handleEvent(rawEvent);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleEvent(buffer);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (isAbortError(error) || signal?.aborted) throw error;
    throw new ApiError(
      "La connexion avec le serveur local s'est interrompue. Réessayez.",
      'NETWORK',
    );
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Le flux est déjà libéré.
    }
  }
}

export async function generateImage(
  input: { keyId?: string; prompt: string },
  signal?: AbortSignal,
): Promise<ImageResult> {
  let response: Response;
  try {
    response = await fetch('/api/image', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(input),
      cache: 'no-store',
      signal,
    });
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw error;
    throw new ApiError(
      "Impossible de joindre le serveur local. Vérifiez qu'il est lancé avec « npm run dev ».",
      'NETWORK',
    );
  }

  if (!response.ok) {
    throw await readError(response, "L'image n'a pas pu être générée.");
  }

  const data = (await response.json().catch(() => null)) as
    | { ok?: boolean; image?: Partial<ImageResult>; error?: { message?: string; code?: string } }
    | null;
  if (data?.error) {
    throw new ApiError(
      typeof data.error.message === 'string' ? data.error.message : "L'image n'a pas pu être générée.",
      typeof data.error.code === 'string' ? data.error.code : 'IMAGE_ERROR',
    );
  }
  const image = data?.image;
  if (!image || typeof image.dataUrl !== 'string' || !image.dataUrl.startsWith('data:image/')) {
    throw new ApiError("Le serveur n'a pas renvoyé d'image valide.", 'IMAGE_BAD_RESPONSE');
  }
  return {
    dataUrl: image.dataUrl,
    mediaType: typeof image.mediaType === 'string' ? image.mediaType : 'image/png',
    prompt: typeof image.prompt === 'string' ? image.prompt : input.prompt,
    provider: typeof image.provider === 'string' ? image.provider : 'Fournisseur',
    model: typeof image.model === 'string' ? image.model : '',
    keyName: typeof image.keyName === 'string' ? image.keyName : undefined,
  };
}
