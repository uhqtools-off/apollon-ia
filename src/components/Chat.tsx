import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ApiError,
  fetchStatus,
  generateImage,
  isAbortError,
  streamChat,
  type ApiStatus,
  type ChatRoleMessage,
} from '../lib/api';
import {
  imageExtensionFromDataUrl,
  looksLikeImageRequest,
  pickImageKey,
  popupHasContent,
  readPromptOverride,
  writePromptOverride,
} from '../lib/site';
import { LogoMark } from './Logo';
import { Markdown } from './Markdown';
import { PromptDialog } from './PromptDialog';
import { WelcomePopup } from './WelcomePopup';
import {
  ArrowUpIcon,
  ChevronDownIcon,
  CopyButton,
  DownloadIcon,
  ImageIcon,
  KeyIcon,
  PlusIcon,
  RefreshIcon,
  SlidersIcon,
  StopIcon,
} from './ui';

const KEY_ERROR_CODES = new Set(['NO_KEY', 'STORE_ERROR']);
const SLASH_IMAGE = /^\/image\s+([\s\S]+)$/i;

type UiMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  kind?: 'text' | 'image';
  error?: string;
  errorCode?: string;
  stopped?: boolean;
  meta?: {
    provider: string;
    model: string;
  };
  image?: {
    dataUrl: string;
    prompt: string;
  };
};

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function historyFrom(messages: UiMessage[]): ChatRoleMessage[] {
  return messages
    .map((message) => ({
      role: message.role,
      content: message.image ? `Image générée : ${message.image.prompt}` : message.content.trim(),
    }))
    .filter((message) => message.content.length > 0);
}

function AlertIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.3 4.2 3.2 17a2 2 0 0 0 1.8 2.9h14a2 2 0 0 0 1.8-2.9L13.7 4.2a2 2 0 0 0-3.4 0Z" />
      <path d="M12 8.8v4.7" />
      <circle cx="12" cy="16.6" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

function Welcome({
  status,
  statusError,
  onRetry,
}: {
  status: ApiStatus | null;
  statusError: string | null;
  onRetry: () => void;
}) {
  const noKeys = Boolean(status && status.keys.length === 0);

  return (
    <div className="welcome welcome--chat">
      <div className="welcome__mark">
        <LogoMark size={32} />
      </div>
      <h1 className="welcome__title">Comment puis-je vous aider&nbsp;?</h1>
      <p className="welcome__text">Posez une question, collez du code ou créez une image.</p>

      {statusError ? (
        <div className="key-callout key-callout--warn">
          <div className="key-callout__head">
            <span className="key-callout__icon">
              <AlertIcon />
            </span>
            <div>
              <strong>Le serveur local ne répond pas</strong>
              <p>{statusError}</p>
            </div>
          </div>
          <div className="key-callout__actions">
            <div className="callout-command">
              <code>npm run dev</code>
              <CopyButton text="npm run dev" label="Copier" copiedLabel="Copié" compact />
            </div>
            <button type="button" className="text-link" onClick={onRetry}>
              Réessayer
            </button>
          </div>
        </div>
      ) : noKeys ? (
        <div className="key-callout">
          <div className="key-callout__head">
            <span className="key-callout__icon">
              <KeyIcon size={15} />
            </span>
            <div>
              <strong>
                {status?.storageError ? 'Fichier de clés illisible' : 'Ajoutez une clé API pour discuter'}
              </strong>
              <p>
                {status?.storageError ??
                  'Lancez le gestionnaire de clés pour ajouter votre clé. Elle reste sur cet ordinateur.'}
              </p>
            </div>
          </div>
          <div className="key-callout__actions">
            <div className="callout-command">
              <code>python key_manager.py</code>
              <CopyButton
                text="python key_manager.py"
                label="Copier"
                copiedLabel="Copié"
                compact
              />
            </div>
            <button type="button" className="text-link" onClick={onRetry}>
              Actualiser
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function MessageError({
  message,
  code,
  onRetry,
}: {
  message: string;
  code?: string;
  onRetry: () => void;
}) {
  const needsKey = Boolean(code && KEY_ERROR_CODES.has(code));
  const needsServer = code === 'NETWORK';
  const isImageError = Boolean(code && code.startsWith('IMAGE_'));
  const command = needsKey ? 'python key_manager.py' : needsServer ? 'npm run dev' : null;
  const title = needsKey
    ? 'Une clé API est nécessaire'
    : needsServer
      ? 'Serveur local injoignable'
      : code === 'IMAGE_UNSUPPORTED'
        ? 'Génération d’image indisponible'
        : isImageError
          ? 'L’image n’a pas pu être créée'
          : 'La réponse s’est arrêtée';

  return (
    <div
      className={`msg-error ${needsKey || needsServer ? 'msg-error--setup' : ''}`.trim()}
      role="alert"
    >
      <div className="msg-error__title">
        <AlertIcon />
        <span>{title}</span>
      </div>
      <p className="msg-error__text">{message}</p>
      {command ? (
        <div className="callout-command">
          <code>{command}</code>
          <CopyButton text={command} label="Copier" copiedLabel="Copié" compact />
        </div>
      ) : null}
      {needsKey || needsServer ? (
        <button type="button" className="text-link" onClick={onRetry}>
          Réessayer
        </button>
      ) : null}
    </div>
  );
}

export function Chat() {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [busyMode, setBusyMode] = useState<'text' | 'image' | null>(null);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [imageMode, setImageMode] = useState(false);
  const [status, setStatus] = useState<ApiStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedKeyId, setSelectedKeyId] = useState('');
  const [localPrompt, setLocalPrompt] = useState<string | null>(
    () => readPromptOverride()?.text ?? null,
  );
  const [promptOpen, setPromptOpen] = useState(false);
  const [popupClosed, setPopupClosed] = useState(false);

  const aliveRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadStatus = useCallback(async (spinner = false) => {
    if (spinner) setRefreshing(true);
    try {
      const data = await fetchStatus();
      if (!aliveRef.current) return;
      const stored = readPromptOverride();
      if (
        stored &&
        (stored.globalPrompt !== data.systemPrompt ||
          !stored.text.trim() ||
          stored.text.trim() === data.systemPrompt.trim())
      ) {
        writePromptOverride(null);
        setLocalPrompt(null);
      }
      setStatus(data);
      setStatusError(null);
    } catch (error) {
      if (!aliveRef.current || isAbortError(error)) return;
      setStatusError(
        error instanceof Error
          ? error.message
          : "Le serveur local ne répond pas. Lancez « npm run dev » puis rechargez la page.",
      );
    } finally {
      if (aliveRef.current && spinner) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    void loadStatus(false);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadStatus(false);
    }, 5000);
    const handleFocus = () => {
      void loadStatus(false);
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      aliveRef.current = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      abortRef.current?.abort();
    };
  }, [loadStatus]);

  const keys = status && !statusError ? status.keys : [];
  const selectedKey = keys.find((key) => key.id === selectedKeyId) ?? null;
  const globalPrompt = status?.systemPrompt ?? '';
  const hasLocalOverride = Boolean(
    localPrompt && localPrompt.trim() && localPrompt.trim() !== globalPrompt.trim(),
  );
  const effectivePrompt = hasLocalOverride ? localPrompt!.trim() : globalPrompt;
  const imageKey = pickImageKey(keys, selectedKey, status?.activeKeyId ?? null);
  const busy = busyMode !== null;

  useEffect(() => {
    if (!status) return;
    const available = status.keys;
    setSelectedKeyId((current) => {
      if (current && available.some((key) => key.id === current)) return current;
      if (status.activeKeyId && available.some((key) => key.id === status.activeKeyId)) {
        return status.activeKeyId;
      }
      return available[0]?.id ?? '';
    });
  }, [status]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    const nextHeight = Math.min(element.scrollHeight, 168);
    element.style.height = `${Math.max(nextHeight, 28)}px`;
    element.style.overflowY = element.scrollHeight > 168 ? 'auto' : 'hidden';
  }, [input]);

  const lastMessage = messages[messages.length - 1];
  const liveAnnouncement =
    busyMode === 'image'
      ? 'Apollon crée une image.'
      : busyMode === 'text'
        ? 'Apollon rédige sa réponse.'
        : lastMessage?.role === 'assistant' && !lastMessage.error && (lastMessage.content || lastMessage.image)
          ? lastMessage.image
            ? 'Image prête.'
            : 'Réponse prête.'
          : '';

  useEffect(() => {
    const element = chatScrollRef.current;
    if (!element || !stickToBottomRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [messages, busyMode]);

  const handleChatScroll = () => {
    const element = chatScrollRef.current;
    if (!element) return;
    const current = element.scrollTop;
    const distance = element.scrollHeight - current - element.clientHeight;
    if (distance < 60) {
      stickToBottomRef.current = true;
    } else if (current < lastScrollTopRef.current - 2) {
      stickToBottomRef.current = false;
    }
    lastScrollTopRef.current = current;
  };

  const focusComposer = () => {
    const element = textareaRef.current;
    if (!element) return;
    element.focus();
    const length = element.value.length;
    element.setSelectionRange(length, length);
  };

  const sendMessage = useCallback(
    async (rawText?: string) => {
      const raw = (rawText ?? input).trim();
      if (!raw || inFlightRef.current) return;

      const slashMatch = SLASH_IMAGE.exec(raw);
      const userText = slashMatch ? slashMatch[1].trim() : raw;
      if (!userText) return;

      const availableImageKey = pickImageKey(keys, selectedKey, status?.activeKeyId ?? null);
      const autoImage =
        !slashMatch && !imageMode && Boolean(availableImageKey) && looksLikeImageRequest(raw);
      const wantsImage = Boolean(slashMatch) || imageMode || autoImage;

      const userMessage: UiMessage = {
        id: createId(),
        role: 'user',
        content: userText,
      };
      const assistantId = createId();
      const history = historyFrom([...messages, userMessage]);

      setInput('');
      stickToBottomRef.current = true;

      const earlyError = statusError
        ? { code: 'NETWORK', message: statusError }
        : status && status.keys.length === 0
          ? status.storageError
            ? { code: 'STORE_ERROR', message: status.storageError }
            : {
                code: 'NO_KEY',
                message:
                  "Aucune clé API active. Lancez le gestionnaire de clés avec « python key_manager.py » pour en ajouter une.",
              }
          : null;

      if (earlyError) {
        setMessages((previous) => [
          ...previous,
          userMessage,
          {
            id: assistantId,
            role: 'assistant',
            content: '',
            kind: wantsImage ? 'image' : 'text',
            error: earlyError.message,
            errorCode: earlyError.code,
          },
        ]);
        focusComposer();
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      inFlightRef.current = true;

      const assistantMessage: UiMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        kind: wantsImage ? 'image' : 'text',
        meta: wantsImage
          ? availableImageKey?.imageModel
            ? { provider: availableImageKey.providerLabel, model: availableImageKey.imageModel }
            : undefined
          : selectedKey
            ? { provider: selectedKey.providerLabel, model: selectedKey.model }
            : undefined,
      };

      setMessages((previous) => [...previous, userMessage, assistantMessage]);
      setBusyMode(wantsImage ? 'image' : 'text');
      setStreamingId(assistantId);

      try {
        if (wantsImage) {
          const result = await generateImage(
            { keyId: selectedKey?.id, prompt: userText },
            controller.signal,
          );
          if (!aliveRef.current) return;
          setMessages((previous) =>
            previous.map((message) =>
              message.id === assistantId
                ? {
                    ...message,
                    image: { dataUrl: result.dataUrl, prompt: result.prompt },
                    meta: { provider: result.provider, model: result.model },
                  }
                : message,
            ),
          );
        } else {
          await streamChat(
            {
              keyId: selectedKey?.id,
              messages: history,
              mode: 'create',
              systemPrompt: hasLocalOverride ? localPrompt!.trim() : undefined,
            },
            {
              onMeta: (meta) => {
                if (!aliveRef.current) return;
                setMessages((previous) =>
                  previous.map((message) =>
                    message.id === assistantId
                      ? { ...message, meta: { provider: meta.provider, model: meta.model } }
                      : message,
                  ),
                );
              },
              onDelta: (delta) => {
                if (!aliveRef.current) return;
                setMessages((previous) =>
                  previous.map((message) =>
                    message.id === assistantId
                      ? { ...message, content: message.content + delta }
                      : message,
                  ),
                );
              },
            },
            controller.signal,
          );
        }
      } catch (error) {
        if (abortRef.current !== controller) return;
        if (!aliveRef.current) return;

        if (controller.signal.aborted || isAbortError(error)) {
          setMessages((previous) =>
            previous.map((message) =>
              message.id === assistantId ? { ...message, stopped: true } : message,
            ),
          );
        } else {
          const apiError =
            error instanceof ApiError
              ? error
              : new ApiError(
                  error instanceof Error
                    ? error.message
                    : 'Une erreur inattendue est survenue.',
                  'UNKNOWN',
                );
          setMessages((previous) =>
            previous.map((message) =>
              message.id === assistantId
                ? { ...message, error: apiError.message, errorCode: apiError.code }
                : message,
            ),
          );
          if (
            apiError.code === 'NO_KEY' ||
            apiError.code === 'KEY_NOT_FOUND' ||
            apiError.code === 'STORE_ERROR' ||
            apiError.code === 'NETWORK'
          ) {
            void loadStatus(false);
          }
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          inFlightRef.current = false;
          if (aliveRef.current) {
            setBusyMode(null);
            setStreamingId(null);
          }
        }
      }
    },
    [
      hasLocalOverride,
      imageMode,
      input,
      keys,
      loadStatus,
      localPrompt,
      messages,
      selectedKey,
      status,
      statusError,
    ],
  );

  const stopStreaming = () => {
    abortRef.current?.abort();
  };

  const newChat = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    inFlightRef.current = false;
    setBusyMode(null);
    setStreamingId(null);
    setMessages([]);
    setInput('');
    setImageMode(false);
    stickToBottomRef.current = true;
    void loadStatus(false);
    focusComposer();
  };

  const closePromptDialog = useCallback(() => setPromptOpen(false), []);
  const closePopup = useCallback(() => setPopupClosed(true), []);

  const applyLocalPrompt = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      const currentGlobal = status?.systemPrompt ?? '';
      if (trimmed && trimmed !== currentGlobal.trim()) {
        writePromptOverride({ globalPrompt: currentGlobal, text: trimmed });
        setLocalPrompt(trimmed);
      } else {
        writePromptOverride(null);
        setLocalPrompt(null);
      }
    },
    [status],
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage();
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  };

  const serverDown = Boolean(statusError);
  const keySelectValue = keys.length ? selectedKeyId : '';
  const statusLabel = serverDown
    ? 'Serveur hors ligne'
    : keys.length
      ? ''
      : status
        ? status.keys.length === 0
          ? 'Aucune clé'
          : ''
        : 'Chargement…';
  const statusDot = serverDown ? 'is-error' : keys.length ? 'is-ok' : 'is-warn';
  const popup = status && !statusError ? status.popup : null;
  const showPopup = Boolean(popup && !popupClosed && popupHasContent(popup));

  return (
    <div className="chat-app">
      <header className="chat-header">
        <div className="chat-header__inner">
          <div className="chat-brand">
            <span className="chat-brand__mark">
              <LogoMark size={20} />
            </span>
            <strong>apollon</strong>
          </div>

          <div className="chat-header__actions">
            {keys.length ? (
              <div className="chat-key">
                <span className={`chat-key__dot ${statusDot}`} />
                <select
                  aria-label="Clé API et modèle utilisés"
                  value={keySelectValue}
                  onChange={(event) => setSelectedKeyId(event.target.value)}
                >
                  {keys.map((key) => (
                    <option key={key.id} value={key.id}>
                      {key.name} — {key.model}
                    </option>
                  ))}
                </select>
                <ChevronDownIcon size={13} className="chat-key__chevron" />
              </div>
            ) : (
              <span className="chat-status">
                <span className={`chat-key__dot ${statusDot}`} />
                {statusLabel}
              </span>
            )}

            <button
              type="button"
              className={`chat-prompt-btn${hasLocalOverride ? ' has-override' : ''}`}
              onClick={() => setPromptOpen(true)}
              disabled={!status}
              aria-label="Modifier le prompt système"
              title={
                hasLocalOverride
                  ? 'Prompt système (personnalisé pour vous)'
                  : 'Modifier le prompt système'
              }
            >
              <SlidersIcon size={15} />
              <span className="chat-prompt-btn__label">Prompt</span>
              {hasLocalOverride ? <span className="chat-prompt-btn__dot" aria-hidden="true" /> : null}
            </button>

            <button
              type="button"
              className="chat-icon-btn"
              onClick={newChat}
              disabled={!messages.length && !busy}
              aria-label="Nouvelle conversation"
              title="Nouvelle conversation"
            >
              <PlusIcon size={15} />
            </button>

            <button
              type="button"
              className="chat-icon-btn"
              onClick={() => void loadStatus(true)}
              aria-label="Actualiser les clés"
              title="Actualiser les clés"
            >
              <RefreshIcon size={15} className={refreshing ? 'is-spinning' : ''} />
            </button>
          </div>
        </div>
      </header>

      <main className="chat-main">
        <section className="chat-pane" aria-label="Conversation">
          <p className="sr-only" role="status" aria-live="polite">
            {liveAnnouncement}
          </p>

          <div
            className="chat-scroll"
            ref={chatScrollRef}
            onScroll={handleChatScroll}
            aria-busy={busy}
          >
            {messages.length === 0 ? (
              <Welcome
                status={status}
                statusError={statusError}
                onRetry={() => void loadStatus(true)}
              />
            ) : (
              <div className="messages">
                {messages.map((message) => {
                  if (message.role === 'user') {
                    return (
                      <article className="msg msg--user" key={message.id}>
                        <div className="msg__head msg__head--user">
                          <span>Vous</span>
                        </div>
                        <div className="msg__bubble">{message.content}</div>
                      </article>
                    );
                  }

                  const streamingThis = busy && message.id === streamingId;
                  const isImage = message.kind === 'image';
                  const ext = message.image ? imageExtensionFromDataUrl(message.image.dataUrl) : 'png';
                  return (
                    <article className="msg msg--assistant" key={message.id}>
                      <div className="msg__head">
                        <span className="msg__avatar">
                          <LogoMark size={17} />
                        </span>
                        <span className="msg__author">Apollon</span>
                        {message.meta ? (
                          <span
                            className="msg__meta"
                            title={`${message.meta.provider} · ${message.meta.model}`}
                          >
                            {message.meta.provider} · {message.meta.model}
                          </span>
                        ) : null}
                      </div>

                      <div className="msg__body">
                        {message.image ? (
                          <figure className="msg-image">
                            <div className="msg-image__frame">
                              <img
                                src={message.image.dataUrl}
                                alt={`Image générée : ${message.image.prompt}`}
                              />
                            </div>
                          </figure>
                        ) : null}

                        {!message.image && message.content ? (
                          <Markdown content={message.content} />
                        ) : null}
                        {busyMode === 'text' && streamingThis && message.content ? (
                          <span className="stream-caret" aria-hidden="true" />
                        ) : null}

                        {streamingThis && !message.content && !message.image && !message.error ? (
                          <div className="thinking" role="status">
                            <span className="thinking__dots" aria-hidden="true">
                              <i />
                              <i />
                              <i />
                            </span>
                            <span>
                              {isImage ? 'Apollon crée l’image…' : 'Apollon réfléchit…'}
                            </span>
                          </div>
                        ) : null}

                        {message.error ? (
                          <MessageError
                            message={message.error}
                            code={message.errorCode}
                            onRetry={() => void loadStatus(true)}
                          />
                        ) : null}

                        {message.stopped && (message.content || message.image) ? (
                          <p className="msg__note">
                            {isImage ? 'Génération interrompue.' : 'Réponse interrompue.'}
                          </p>
                        ) : null}
                        {message.stopped && !message.content && !message.image && !message.error ? (
                          <p className="msg__note">
                            {isImage
                              ? 'Génération interrompue avant l’obtention de l’image.'
                              : 'Réponse interrompue avant le début de la génération.'}
                          </p>
                        ) : null}

                        {message.image && !streamingThis ? (
                          <div className="msg__tools">
                            <a
                              className="copy-btn copy-btn--compact"
                              href={message.image.dataUrl}
                              download={`apollon-${message.id.slice(0, 8)}.${ext}`}
                              aria-label="Télécharger l’image"
                              title="Télécharger l’image"
                            >
                              <DownloadIcon size={14} />
                              <span>Télécharger</span>
                            </a>
                            <CopyButton
                              text={message.image.prompt}
                              label="Copier le prompt"
                              copiedLabel="Prompt copié"
                              compact
                            />
                          </div>
                        ) : null}

                        {message.content && !streamingThis && !message.image ? (
                          <div className="msg__tools">
                            <CopyButton
                              text={message.content}
                              label="Copier la réponse"
                              copiedLabel="Réponse copiée"
                              compact
                            />
                          </div>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          <form className="composer" onSubmit={handleSubmit}>
            <div className="composer__box">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={imageMode ? 'Décrivez l’image à générer…' : 'Écrivez votre message…'}
                aria-label={imageMode ? 'Description de l’image à générer' : 'Votre message'}
                maxLength={imageMode ? 4000 : 20000}
                spellCheck
              />
              <div className="composer__bar">
                <div className="composer__left">
                  <button
                    type="button"
                    className={`image-toggle${imageMode ? ' is-active' : ''}`}
                    onClick={() => setImageMode((value) => !value)}
                    disabled={busy}
                    aria-pressed={imageMode}
                    aria-label="Créer une image"
                    title={
                      imageMode
                        ? 'Revenir au chat texte'
                        : 'Créer une image (ou tapez /image suivi de votre description)'
                    }
                  >
                    <ImageIcon size={14} />
                    <span>Image</span>
                  </button>
                  <span className="composer__context">
                    <span
                      className={`composer__context-dot${imageMode && !imageKey ? ' is-warn' : ''}`}
                    />
                    {imageMode ? (
                      imageKey ? (
                        <>
                          <span className="composer__provider">Image</span>
                          <span className="composer__sep">/</span>
                          <span className="composer__model">
                            {imageKey.providerLabel} · {imageKey.imageModel}
                          </span>
                        </>
                      ) : (
                        'Aucun modèle d’image'
                      )
                    ) : selectedKey ? (
                      <>
                        <span className="composer__provider">{selectedKey.providerLabel}</span>
                        <span className="composer__sep">/</span>
                        <span className="composer__model">{selectedKey.model}</span>
                      </>
                    ) : (
                      'Aucun modèle actif'
                    )}
                  </span>
                </div>
                {busy ? (
                  <button
                    type="button"
                    className="send-btn send-btn--stop"
                    onClick={stopStreaming}
                    aria-label="Arrêter la génération"
                    title="Arrêter"
                  >
                    <StopIcon size={13} />
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="send-btn"
                    disabled={!input.trim()}
                    aria-label={imageMode ? 'Générer l’image' : 'Envoyer le message'}
                    title={imageMode ? 'Générer l’image' : 'Envoyer'}
                  >
                    <ArrowUpIcon size={18} />
                  </button>
                )}
              </div>
            </div>
            <p className="composer__hint">
              <span>Entrée pour envoyer</span>
              <span>Maj + Entrée pour une nouvelle ligne</span>
            </p>
          </form>
        </section>
      </main>

      {showPopup && popup ? <WelcomePopup popup={popup} onClose={closePopup} /> : null}

      <PromptDialog
        open={promptOpen}
        onClose={closePromptDialog}
        globalPrompt={globalPrompt}
        effectivePrompt={effectivePrompt}
        hasLocalOverride={hasLocalOverride}
        onApplyLocal={applyLocalPrompt}
      />
    </div>
  );
}
