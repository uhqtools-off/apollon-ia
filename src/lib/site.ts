import type { ApiKeyPublic, PopupSettings } from './api';

export type StoredPromptOverride = {
  globalPrompt: string;
  text: string;
};

const PROMPT_OVERRIDE_KEY = 'apollon.promptOverride.v1';

export function readPromptOverride(): StoredPromptOverride | null {
  try {
    const raw = window.localStorage.getItem(PROMPT_OVERRIDE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPromptOverride> | null;
    if (
      parsed &&
      typeof parsed.globalPrompt === 'string' &&
      typeof parsed.text === 'string' &&
      parsed.text.trim()
    ) {
      return { globalPrompt: parsed.globalPrompt, text: parsed.text };
    }
    return null;
  } catch {
    return null;
  }
}

export function writePromptOverride(value: StoredPromptOverride | null): void {
  try {
    if (!value) {
      window.localStorage.removeItem(PROMPT_OVERRIDE_KEY);
    } else {
      window.localStorage.setItem(PROMPT_OVERRIDE_KEY, JSON.stringify(value));
    }
  } catch {
    // Stockage local indisponible : le prompt reste modifiable pour la session.
  }
}

export function pickImageKey(
  keys: ApiKeyPublic[],
  selectedKey: ApiKeyPublic | null,
  activeKeyId: string | null,
): ApiKeyPublic | null {
  if (selectedKey?.imageModel) return selectedKey;
  const active = keys.find((key) => key.id === activeKeyId);
  if (active?.imageModel) return active;
  return keys.find((key) => Boolean(key.imageModel)) ?? null;
}

export function popupHasContent(popup: PopupSettings): boolean {
  return Boolean(
    popup.enabled && (popup.text.trim() || popup.image.trim() || popup.buttonUrl.trim()),
  );
}

export function imageExtensionFromDataUrl(dataUrl: string): string {
  const match = /^data:image\/([a-z0-9.+-]+);/i.exec(dataUrl);
  const type = match?.[1]?.toLowerCase() ?? 'png';
  if (type === 'jpeg' || type === 'jpg') return 'jpg';
  if (type === 'svg+xml') return 'svg';
  return type.replace(/[^a-z0-9]/g, '') || 'png';
}

const CODE_OR_TECH_CONTEXT =
  /\b(?:code|script|programme|fonction|function|python|javascript|typescript|js|ts|react|html|css|svg|api|prompt|algorithme|algorithm|classe|class|composant|component|sql|regex|erreur|error|debug|bug|exemple|example|tutoriel|tutorial)\b/i;

const NOT_A_REQUEST =
  /^(?:comment|how|pourquoi|why|qu[e’']|quoi|what|explique|explain|écris|ecris|write|corrige|fix|débugge|debug|lis|read)\b/i;

const POLITE =
  "(?:(?:peux[- ]tu|pourrais[- ]tu|est[- ]ce que tu peux|tu peux|can you|could you|would you|please|stp|s[’']il te pla[iî]t)[,\\s]+)*";

const IMAGE_VERBS =
  'génère|genere|générer|generer|crée|cree|créer|creer|fais|faire|produis|produire|invente|inventer|imagine|imaginer';
const IMAGE_VERBS_EN = 'generate|create|make|render|produce|design';
const IMAGE_NOUNS =
  "image|images|photo|photos|illustration|illustrations|dessin|dessins|drawing|picture|pictures|logo|logotype|affiche|poster|avatar|wallpaper|fond d[’']?écran|bannière|banner|icône|icon|portrait|paysage|landscape|artwork|peinture|sketch|croquis|sticker|mockup|visuel|visual";

const VERB_NOUN = new RegExp(
  `^${POLITE}(?:${IMAGE_VERBS}|${IMAGE_VERBS_EN})(?![a-zà-ÿ])[\\s\\S]{0,80}?(?:${IMAGE_NOUNS})(?![a-zà-ÿ])`,
  'i',
);
const DRAW_ONLY = new RegExp(
  `^${POLITE}(?:dessine|dessiner|draw|peins|peindre|paint)(?![a-zà-ÿ])`,
  'i',
);

/**
 * Détecte une demande d'image claire et impérative (« génère une image de… »,
 * « dessine-moi… ») sans intercepter les questions techniques ou de code.
 */
export function looksLikeImageRequest(text: string): boolean {
  const clean = text.trim();
  if (!clean || clean.length > 600) return false;
  if (NOT_A_REQUEST.test(clean)) return false;
  if (CODE_OR_TECH_CONTEXT.test(clean)) return false;
  return VERB_NOUN.test(clean) || DRAW_ONLY.test(clean);
}
