import { useEffect, useId, useRef, useState } from 'react';
import type { PopupSettings } from '../lib/api';
import { LogoMark } from './Logo';
import { ArrowUpRightIcon, CloseIcon } from './ui';

function isSafeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function WelcomePopup({
  popup,
  onClose,
}: {
  popup: PopupSettings;
  onClose: () => void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [popup.image]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const image = popup.image.trim();
  const showImage = Boolean(image && !imageFailed);
  const text = popup.text.trim();
  const url = popup.buttonUrl.trim();
  const showButton = Boolean(url && isSafeHttpUrl(url));
  const label = popup.buttonLabel.trim() || 'En savoir plus';

  return (
    <div
      className="popup-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="site-popup"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button
          ref={closeRef}
          type="button"
          className="site-popup__close"
          onClick={onClose}
          aria-label="Fermer le popup"
          title="Fermer"
        >
          <CloseIcon size={16} />
        </button>

        <div className={`site-popup__grid${showImage ? '' : ' site-popup__grid--text'}`}>
          {showImage ? (
            <div className="site-popup__media">
              <img src={image} alt="" onError={() => setImageFailed(true)} />
            </div>
          ) : null}
          <div className="site-popup__content">
            <span className="site-popup__brand">
              <LogoMark size={18} />
              <span>apollon</span>
            </span>
            {text ? (
              <p className="site-popup__text" id={titleId}>
                {text}
              </p>
            ) : (
              <span id={titleId} className="sr-only">
                Annonce
              </span>
            )}
          </div>
        </div>

        {showButton ? (
          <div className="site-popup__foot">
            <a
              className="site-popup__cta"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>{label}</span>
              <ArrowUpRightIcon size={15} />
            </a>
          </div>
        ) : null}
      </div>
    </div>
  );
}
