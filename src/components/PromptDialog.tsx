import { useEffect, useId, useRef, useState } from 'react';
import { CloseIcon } from './ui';

const MAX_PROMPT_CHARS = 8000;

type PromptDialogProps = {
  open: boolean;
  onClose: () => void;
  globalPrompt: string;
  effectivePrompt: string;
  hasLocalOverride: boolean;
  onApplyLocal: (text: string) => void;
};

type Notice = { kind: 'error' | 'success'; text: string } | null;

export function PromptDialog({
  open,
  onClose,
  globalPrompt,
  effectivePrompt,
  hasLocalOverride,
  onApplyLocal,
}: PromptDialogProps) {
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const titleId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(effectivePrompt || globalPrompt);
    setNotice(null);
    const timer = window.setTimeout(() => {
      const element = textareaRef.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    }, 40);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
    // Le brouillon est initialisé uniquement à l'ouverture de la fenêtre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const trimmed = draft.trim();

  const handleApplyLocal = () => {
    if (!trimmed) {
      setNotice({ kind: 'error', text: 'Le prompt système ne peut pas être vide.' });
      return;
    }
    if (draft.length > MAX_PROMPT_CHARS) {
      setNotice({
        kind: 'error',
        text: `Le prompt système est trop long (${MAX_PROMPT_CHARS} caractères maximum).`,
      });
      return;
    }
    onApplyLocal(trimmed);
    setDraft(trimmed);
    setNotice({
      kind: 'success',
      text:
        trimmed === globalPrompt.trim()
          ? 'Le prompt global est de nouveau utilisé pour vous.'
          : 'Prompt enregistré pour vous. Il s’applique à vos conversations dans ce navigateur.',
    });
  };

  const handleUseGlobal = () => {
    setDraft(globalPrompt);
    onApplyLocal(globalPrompt);
    setNotice({ kind: 'success', text: 'Le prompt global est de nouveau utilisé pour vous.' });
  };

  return (
    <div
      className="prompt-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="prompt-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="prompt-dialog__head">
          <div>
            <h2 className="prompt-dialog__title" id={titleId}>
              Prompt système
            </h2>
            <p className="prompt-dialog__sub">
              Ce texte guide l’IA pour vos conversations dans ce navigateur. Pour changer le prompt
              reçu par tous les visiteurs, utilisez l’onglet « Prompt système » de{' '}
              <code>key_manager.py</code>.
            </p>
          </div>
          <button
            type="button"
            className="prompt-dialog__close"
            onClick={onClose}
            aria-label="Fermer"
            title="Fermer"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="prompt-dialog__body">
          <textarea
            ref={textareaRef}
            className="prompt-dialog__textarea"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (notice) setNotice(null);
            }}
            maxLength={MAX_PROMPT_CHARS}
            spellCheck
            aria-label="Prompt système"
            placeholder="Décrivez comment l’IA doit répondre…"
          />
          <div className="prompt-dialog__meta">
            <span>
              {draft.length} / {MAX_PROMPT_CHARS} caractères
            </span>
            {hasLocalOverride ? (
              <span className="prompt-dialog__badge">Prompt personnalisé actif</span>
            ) : (
              <span>Prompt global utilisé</span>
            )}
          </div>
        </div>

        {notice ? (
          <p
            className={`prompt-dialog__message ${notice.kind === 'error' ? 'is-error' : 'is-success'}`}
            role={notice.kind === 'error' ? 'alert' : 'status'}
          >
            {notice.text}
          </p>
        ) : null}

        <div className="prompt-dialog__actions">
          <div className="prompt-dialog__actions-left">
            <button type="button" className="prompt-btn" onClick={onClose}>
              Fermer
            </button>
            {hasLocalOverride ? (
              <button type="button" className="prompt-btn" onClick={handleUseGlobal}>
                Revenir au prompt global
              </button>
            ) : null}
          </div>
          <div className="prompt-dialog__actions-right">
            <button
              type="button"
              className="prompt-btn prompt-btn--primary"
              onClick={handleApplyLocal}
              disabled={!trimmed}
            >
              Enregistrer pour moi
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
