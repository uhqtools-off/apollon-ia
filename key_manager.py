#!/usr/bin/env python3
"""Apollon — gestionnaire local (Tkinter) : clés API, prompt système et popup.

Lancement :
    python key_manager.py

Options utiles :
    python key_manager.py --list    affiche les clés enregistrées (masquées)
    python key_manager.py --check   vérifie le fichier de clés et les réglages

Fichiers locaux (jamais exposés bruts au navigateur) :
    data/api-keys.json     clés API des fournisseurs
    data/settings.json     prompt système public + réglages du popup
    data/popup-image.*     image locale du popup (PNG, JPG, GIF, WebP, AVIF)
"""

from __future__ import annotations

import argparse
import json
import os
import queue
import sys
import threading
import uuid
import webbrowser
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib import error as urlerror
from urllib import parse as urlparse
from urllib import request as urlrequest

import tkinter as tk
from tkinter import filedialog, messagebox, ttk

BASE_DIR = Path(__file__).resolve().parent
CATALOG_FILE = BASE_DIR / "shared" / "providers.json"
DEFAULTS_FILE = BASE_DIR / "shared" / "defaults.json"

MAX_SYSTEM_PROMPT_CHARS = 8000
MAX_POPUP_TEXT_CHARS = 2000
MAX_BUTTON_LABEL_CHARS = 80
MAX_POPUP_IMAGE_BYTES = 10 * 1024 * 1024
POPUP_IMAGE_STEM = "popup-image"
POPUP_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif")


def _default_data_file() -> Path:
    override = os.environ.get("APOLLON_KEYS_FILE")
    if override:
        return Path(override).expanduser().resolve()
    return BASE_DIR / "data" / "api-keys.json"


def _default_settings_file() -> Path:
    override = os.environ.get("APOLLON_SETTINGS_FILE")
    if override:
        return Path(override).expanduser().resolve()
    return BASE_DIR / "data" / "settings.json"


DATA_FILE = _default_data_file()
SETTINGS_FILE = _default_settings_file()

C = {
    "bg": "#08080A",
    "panel": "#0C0C10",
    "card": "#111116",
    "field": "#0A0A0E",
    "border": "#25252E",
    "text": "#F4EFE6",
    "soft": "#B8B1A6",
    "muted": "#827D75",
    "faint": "#5F5B55",
    "gold": "#FFB454",
    "gold_hi": "#FFD998",
    "gold_hover": "#FFC978",
    "gold_bg": "#201810",
    "success": "#A9D88F",
    "danger": "#FF7B6E",
    "ink": "#1B130A",
}

FALLBACK_SYSTEM_PROMPT = (
    "Tu es Apollon, un assistant d'ingénierie logicielle exigeant, clair et pragmatique.\n\n"
    "Principes :\n"
    "- Réponds dans la langue de l'utilisateur (français par défaut).\n"
    "- Va droit au but. Structure les réponses longues avec des titres courts et des listes lisibles.\n"
    "- Fournis du code complet, exécutable et idiomatique. Évite les extraits tronqués, les placeholders inutiles et les commentaires qui répètent le code.\n"
    "- Place chaque bloc de code dans un bloc Markdown commençant par le langage. Quand c'est utile, ajoute un nom de fichier sur la même ligne d'ouverture, par exemple : ```tsx src/App.tsx.\n"
    "- Si une information essentielle manque et empêche une réponse fiable, pose une question ciblée. Sinon, fais une hypothèse raisonnable et signale-la en une phrase.\n"
    "- Explique brièvement les décisions importantes et les pièges après le code. Ne prétends jamais avoir exécuté du code ou lu des fichiers que l'utilisateur n'a pas fournis.\n"
    "- Tu peux créer des images : si l'utilisateur en demande une, invite-le à utiliser le bouton « Image » du chat (ou la commande /image), puis décris brièvement l'image à générer."
)

FALLBACK_PROVIDERS: list[dict[str, Any]] = [
    {
        "id": "openai",
        "label": "OpenAI",
        "protocol": "openai",
        "baseUrl": "https://api.openai.com/v1",
        "defaultModel": "gpt-6.3-astra",
        "models": ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna"],
        "defaultImageModel": "gpt-image-2.6-flare",
        "imageModels": ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"],
        "keyPlaceholder": "sk-...",
        "docsUrl": "https://platform.openai.com/api-keys",
    },
    {
        "id": "anthropic",
        "label": "Anthropic",
        "protocol": "anthropic",
        "baseUrl": "https://api.anthropic.com/v1",
        "defaultModel": "claude-opus-5-5",
        "models": ["claude-opus-5-5", "claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"],
        "defaultImageModel": "",
        "imageModels": [],
        "keyPlaceholder": "sk-ant-...",
        "docsUrl": "https://console.anthropic.com/settings/keys",
    },
    {
        "id": "gemini",
        "label": "Google Gemini",
        "protocol": "gemini",
        "baseUrl": "https://generativelanguage.googleapis.com/v1beta",
        "defaultModel": "gemini-4-neon",
        "models": ["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen"],
        "defaultImageModel": "gemini-nano-banana-2.1",
        "imageModels": ["gemini-nano-banana-2.1", "gemini-3-pro-image", "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"],
        "keyPlaceholder": "AIza...",
        "docsUrl": "https://aistudio.google.com/apikey",
    },
    {
        "id": "deadcow",
        "label": "DeadCow AI",
        "protocol": "openai",
        "baseUrl": "https://deadcow-ai.lol/v1",
        "defaultModel": "deadcow-flash",
        "models": [
            "deadcow-flash",
            "deadcow-v10",
            "deadcow-v9",
            "deadcow-v8",
            "deadcow-v7",
            "deadcow-v6",
            "deadcow-v5",
        ],
        "defaultImageModel": "",
        "imageModels": [],
        "keyPlaceholder": "dc_live_...",
        "docsUrl": "https://deadcow-ai.lol/api",
        "tagline": "DeadCow Flash · v10 · v9",
    },
    {
        "id": "custom",
        "label": "Compatible OpenAI",
        "protocol": "openai",
        "baseUrl": "",
        "defaultModel": "",
        "models": [],
        "defaultImageModel": "",
        "imageModels": [],
        "keyPlaceholder": "Clé de votre endpoint",
        "docsUrl": "",
    },
]


class StoreError(Exception):
    """Erreur de lecture ou d'écriture du fichier de clés."""


class SettingsError(Exception):
    """Erreur de lecture, validation ou écriture des réglages du site."""


# ---------------------------------------------------------------------------
# Données, catalogue et réglages
# ---------------------------------------------------------------------------


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def is_http_url(value: Any) -> bool:
    text = str(value or "").strip()
    if not text:
        return False
    parsed = urlparse.urlparse(text)
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


def validate_http_url(value: str, label: str, required: bool = False) -> str | None:
    text = str(value or "").strip()
    if not text:
        return f"{label} est obligatoire." if required else None
    if not is_http_url(text):
        return f"{label} doit commencer par http:// ou https://."
    return None


def _default_popup() -> dict[str, Any]:
    return {"enabled": False, "text": "", "image": "", "buttonLabel": "", "buttonUrl": ""}


def normalize_popup(raw: Any, base: dict[str, Any] | None = None) -> dict[str, Any]:
    """Normalisation tolérante utilisée à la lecture et à l'enregistrement."""
    fallback = base if isinstance(base, dict) else _default_popup()
    if not isinstance(raw, dict):
        return {
            "enabled": bool(fallback.get("enabled", False)),
            "text": str(fallback.get("text") or ""),
            "image": str(fallback.get("image") or ""),
            "buttonLabel": str(fallback.get("buttonLabel") or ""),
            "buttonUrl": str(fallback.get("buttonUrl") or ""),
        }

    def as_text(key: str, limit: int, default: str = "") -> str:
        value = raw.get(key, fallback.get(key, default))
        return value.strip()[:limit] if isinstance(value, str) else str(fallback.get(key, default) or "")[:limit]

    enabled_value = raw.get("enabled", fallback.get("enabled", False))
    enabled = enabled_value if isinstance(enabled_value, bool) else False

    image_value = raw.get("image", fallback.get("image", ""))
    image = image_value.strip() if isinstance(image_value, str) else ""
    if image.startswith("/api/popup-image"):
        image = "/api/popup-image"
    elif image and not is_http_url(image):
        image = ""
    image = image[:2000]

    button_url_value = raw.get("buttonUrl", fallback.get("buttonUrl", ""))
    button_url = button_url_value.strip() if isinstance(button_url_value, str) else ""
    if button_url and not is_http_url(button_url):
        button_url = ""
    button_url = button_url[:1000]

    return {
        "enabled": enabled,
        "text": as_text("text", MAX_POPUP_TEXT_CHARS),
        "image": image,
        "buttonLabel": as_text("buttonLabel", MAX_BUTTON_LABEL_CHARS),
        "buttonUrl": button_url,
    }


def load_default_settings() -> dict[str, Any]:
    prompt = FALLBACK_SYSTEM_PROMPT
    popup = _default_popup()
    try:
        payload = json.loads(DEFAULTS_FILE.read_text(encoding="utf-8"))
        if isinstance(payload, dict):
            candidate = payload.get("systemPrompt")
            if isinstance(candidate, str) and candidate.strip():
                prompt = candidate.strip()
            popup = normalize_popup(payload.get("popup"))
    except (OSError, ValueError):
        pass
    return {"systemPrompt": prompt, "popup": popup}


def empty_settings() -> dict[str, Any]:
    defaults = load_default_settings()
    return {
        "version": 1,
        "systemPrompt": defaults["systemPrompt"],
        "popup": defaults["popup"],
        "updatedAt": "",
    }


def load_settings(path: Path | str | None = None) -> dict[str, Any]:
    target = Path(path) if path else SETTINGS_FILE
    if not target.exists():
        return empty_settings()
    try:
        raw_text = target.read_text(encoding="utf-8")
    except OSError as exc:
        raise SettingsError(f"Lecture impossible du fichier des réglages : {exc}") from exc
    try:
        data = json.loads(raw_text)
    except ValueError as exc:
        raise SettingsError("Le fichier des réglages n'est pas un JSON valide.") from exc
    if not isinstance(data, dict):
        raise SettingsError("Le format du fichier des réglages est inattendu.")

    defaults = load_default_settings()
    prompt = data.get("systemPrompt")
    if not isinstance(prompt, str) or not prompt.strip():
        prompt = defaults["systemPrompt"]
    popup = normalize_popup(data.get("popup"), base=defaults["popup"])
    return {
        "version": 1,
        "systemPrompt": prompt.strip()[:MAX_SYSTEM_PROMPT_CHARS],
        "popup": popup,
        "updatedAt": str(data.get("updatedAt") or ""),
    }


def save_settings(settings: dict[str, Any], path: Path | str | None = None) -> None:
    target = Path(path) if path else SETTINGS_FILE
    prompt = str(settings.get("systemPrompt") or "").strip()
    if not prompt:
        raise SettingsError("Le prompt système ne peut pas être vide.")
    if len(prompt) > MAX_SYSTEM_PROMPT_CHARS:
        raise SettingsError(
            f"Le prompt système est trop long ({MAX_SYSTEM_PROMPT_CHARS} caractères maximum)."
        )
    popup = normalize_popup(settings.get("popup"))
    stamp = now_iso()
    payload = {"version": 1, "systemPrompt": prompt, "popup": popup, "updatedAt": stamp}
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name + ".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, target)
    except OSError as exc:
        raise SettingsError(f"Enregistrement impossible : {exc}") from exc

    settings["version"] = 1
    settings["systemPrompt"] = prompt
    settings["popup"] = popup
    settings["updatedAt"] = stamp


def popup_image_dir(path: Path | str | None = None) -> Path:
    target = Path(path) if path else SETTINGS_FILE
    return target.parent


def find_popup_image(path: Path | str | None = None) -> Path | None:
    folder = popup_image_dir(path)
    for ext in POPUP_IMAGE_EXTS:
        candidate = folder / f"{POPUP_IMAGE_STEM}{ext}"
        if candidate.is_file():
            return candidate
    return None


def remove_popup_image(path: Path | str | None = None) -> None:
    folder = popup_image_dir(path)
    for ext in POPUP_IMAGE_EXTS:
        candidate = folder / f"{POPUP_IMAGE_STEM}{ext}"
        try:
            if candidate.exists():
                candidate.unlink()
        except OSError:
            pass


def popup_image_extension(filename: str) -> str | None:
    ext = Path(str(filename or "")).suffix.lower()
    return ext if ext in POPUP_IMAGE_EXTS else None


def save_popup_image(source: Path | str, path: Path | str | None = None) -> Path:
    src = Path(source)
    if not src.is_file():
        raise SettingsError("Le fichier image choisi est introuvable.")
    ext = popup_image_extension(src.name)
    if ext is None:
        raise SettingsError(
            "Format d'image non pris en charge. Utilisez PNG, JPG, GIF, WebP ou AVIF."
        )
    try:
        size = src.stat().st_size
        if size > MAX_POPUP_IMAGE_BYTES:
            raise SettingsError("L'image est trop volumineuse (10 Mo maximum).")
        data = src.read_bytes()
    except OSError as exc:
        raise SettingsError(f"Lecture de l'image impossible : {exc}") from exc

    folder = popup_image_dir(path)
    target = folder / f"{POPUP_IMAGE_STEM}{ext}"
    tmp = folder / f".{POPUP_IMAGE_STEM}{ext}.tmp"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        tmp.write_bytes(data)
        os.replace(tmp, target)
        for other_ext in POPUP_IMAGE_EXTS:
            other = folder / f"{POPUP_IMAGE_STEM}{other_ext}"
            if other != target and other.exists():
                other.unlink()
    except OSError as exc:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        raise SettingsError(f"Enregistrement de l'image impossible : {exc}") from exc
    return target


def normalize_base_url(value: Any) -> str:
    return str(value or "").strip().rstrip("/")


def load_providers() -> list[dict[str, Any]]:
    try:
        payload = json.loads(CATALOG_FILE.read_text(encoding="utf-8"))
        providers = [
            item
            for item in payload.get("providers", [])
            if isinstance(item, dict) and item.get("id") and item.get("label")
        ]
        if providers:
            for item in providers:
                item.setdefault("protocol", "openai")
                item.setdefault("baseUrl", "")
                item.setdefault("defaultModel", "")
                item.setdefault("models", [])
                item.setdefault("defaultImageModel", "")
                item.setdefault("imageModels", [])
                item.setdefault("keyPlaceholder", "Collez votre clé API")
                item.setdefault("docsUrl", "")
            return providers
    except (OSError, ValueError, AttributeError):
        pass
    return [dict(item) for item in FALLBACK_PROVIDERS]


def mask_key(value: str) -> str:
    key = str(value or "")
    if len(key) <= 10:
        return "••••••"
    return f"{key[:3]}••••••{key[-4:]}"


def _clean_entry(provider_map: dict[str, dict[str, Any]], raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    key_id = str(raw.get("id") or "").strip()
    api_key = str(raw.get("apiKey") or "").strip()
    provider_id = str(raw.get("provider") or "").strip()
    if not key_id or not api_key or not provider_id:
        return None

    provider = provider_map.get(provider_id, {})
    label = str(provider.get("label") or raw.get("providerLabel") or provider_id)
    default_base = str(provider.get("baseUrl") or "")
    default_model = str(provider.get("defaultModel") or "")
    protocol = str(provider.get("protocol") or "openai")
    default_image = str(provider.get("defaultImageModel") or "").strip()
    raw_image = str(raw.get("imageModel") or "").strip()
    image_model = "" if protocol == "anthropic" else (raw_image or default_image)

    return {
        "id": key_id,
        "name": str(raw.get("name") or "").strip() or label,
        "provider": provider_id,
        "apiKey": api_key,
        "model": str(raw.get("model") or "").strip() or default_model,
        "imageModel": image_model,
        "baseUrl": normalize_base_url(raw.get("baseUrl") or default_base),
        "createdAt": str(raw.get("createdAt") or ""),
        "updatedAt": str(raw.get("updatedAt") or ""),
    }


def empty_store() -> dict[str, Any]:
    return {"version": 1, "activeId": None, "keys": []}


def load_store(
    path: Path | str | None = None,
    providers: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    target = Path(path) if path else DATA_FILE
    if not target.exists():
        return empty_store()

    try:
        raw_text = target.read_text(encoding="utf-8")
    except OSError as exc:
        raise StoreError(f"Lecture impossible du fichier de clés : {exc}") from exc

    try:
        data = json.loads(raw_text)
    except ValueError as exc:
        raise StoreError("Le fichier des clés n'est pas un JSON valide.") from exc

    if not isinstance(data, dict) or not isinstance(data.get("keys"), list):
        raise StoreError("Le format du fichier des clés est inattendu.")

    provider_map = {item["id"]: item for item in (providers or load_providers())}
    keys = [
        cleaned
        for cleaned in (_clean_entry(provider_map, raw_key) for raw_key in data["keys"])
        if cleaned
    ]

    active_id = data.get("activeId")
    if not isinstance(active_id, str) or not any(key["id"] == active_id for key in keys):
        active_id = keys[0]["id"] if keys else None

    return {"version": 1, "activeId": active_id, "keys": keys}


def save_store(store: dict[str, Any], path: Path | str | None = None) -> None:
    target = Path(path) if path else DATA_FILE
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name + ".tmp")
        payload = {
            "version": 1,
            "activeId": store.get("activeId"),
            "keys": list(store.get("keys", [])),
        }
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, target)
    except OSError as exc:
        raise StoreError(f"Enregistrement impossible : {exc}") from exc


def _backup_corrupt_file(target: Path) -> Path | None:
    if not target.exists():
        return None
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup = target.with_name(f"{target.stem}.corrupt-{stamp}{target.suffix}")
    try:
        bak = target.with_name(target.name + ".bak")
        os.replace(target, bak)
        os.replace(bak, backup)
        return backup
    except OSError:
        return None


def backup_corrupt_store(path: Path | str | None = None) -> Path | None:
    target = Path(path) if path else DATA_FILE
    return _backup_corrupt_file(target)


def backup_corrupt_settings(path: Path | str | None = None) -> Path | None:
    target = Path(path) if path else SETTINGS_FILE
    return _backup_corrupt_file(target)


# ---------------------------------------------------------------------------
# Vérification des clés et test de connexion
# ---------------------------------------------------------------------------


def validate_base_url(value: str, required: bool) -> str | None:
    url = normalize_base_url(value)
    if not url:
        return "L'URL de base est obligatoire pour ce fournisseur." if required else None
    parsed = urlparse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return "L'URL de base doit commencer par http:// ou https://."
    return None


def _http_message(body: str) -> str:
    try:
        payload = json.loads(body)
    except ValueError:
        return ""
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict) and isinstance(error.get("message"), str):
            return error["message"].strip()
        if isinstance(error, str):
            return error.strip()
        if isinstance(payload.get("message"), str):
            return payload["message"].strip()
    return ""


def test_connection(
    provider: dict[str, Any],
    api_key: str,
    model: str,
    base_url: str,
    timeout: float = 15.0,
) -> tuple[bool, str]:
    """Teste la clé auprès du fournisseur sans jamais l'afficher."""
    key = str(api_key or "").strip()
    if not key:
        return False, "Collez votre clé API avant de tester la connexion."

    base = normalize_base_url(base_url) or normalize_base_url(provider.get("baseUrl") or "")
    url_error = validate_base_url(base, required=True)
    if url_error:
        return False, url_error

    protocol = str(provider.get("protocol") or "openai")
    provider_id = str(provider.get("id") or "")
    headers: dict[str, str] = {"Accept": "application/json", "User-Agent": "apollon-key-manager/1.0"}

    if protocol == "anthropic":
        url = f"{base}/models"
        headers["x-api-key"] = key
        headers["anthropic-version"] = "2023-06-01"
    elif protocol == "gemini":
        url = f"{base}/models"
        headers["x-goog-api-key"] = key
    elif provider_id == "openrouter":
        url = f"{base}/auth/key"
        headers["Authorization"] = f"Bearer {key}"
    else:
        url = f"{base}/models"
        headers["Authorization"] = f"Bearer {key}"

    def fetch(target_url: str) -> tuple[int, str]:
        request = urlrequest.Request(target_url, headers=headers, method="GET")
        with urlrequest.urlopen(request, timeout=timeout) as response:
            return response.status, response.read(4096).decode("utf-8", errors="replace")

    try:
        try:
            status, _body = fetch(url)
        except urlerror.HTTPError as exc:
            if provider_id == "openrouter" and exc.code == 404:
                headers["Authorization"] = f"Bearer {key}"
                status, _body = fetch(f"{base}/models")
            else:
                raise
        if 200 <= status < 300:
            return True, "Clé valide — connexion établie."
        return False, f"Le fournisseur a répondu avec le statut {status}."
    except urlerror.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace")
        except Exception:  # noqa: BLE001
            pass
        detail = _http_message(body)
        if exc.code in (401, 403):
            message = "Clé refusée par le fournisseur. Vérifiez votre clé API."
        elif exc.code == 404:
            message = "URL de base introuvable (404). Vérifiez le fournisseur et l'URL."
        elif exc.code == 429:
            message = "Trop de requêtes (429). Réessayez dans un instant."
        elif exc.code >= 500:
            message = f"Le fournisseur est indisponible pour le moment ({exc.code})."
        else:
            message = f"Le fournisseur a refusé la requête ({exc.code})."
        return False, f"{message} {detail}".strip()
    except urlerror.URLError as exc:
        reason = getattr(exc, "reason", exc)
        if isinstance(reason, TimeoutError) or "timed out" in str(reason).lower():
            return False, "Le fournisseur ne répond pas à temps. Réessayez."
        return False, "Connexion impossible : vérifiez l'URL de base et votre réseau."
    except TimeoutError:
        return False, "Le fournisseur ne répond pas à temps. Réessayez."
    except (ValueError, OSError):
        return False, "Connexion impossible : vérifiez l'URL de base et votre réseau."


# ---------------------------------------------------------------------------
# Interface Tkinter
# ---------------------------------------------------------------------------


class KeyManager:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.providers = load_providers()
        self.provider_by_label = {item["label"]: item for item in self.providers}
        self.store = empty_store()
        self.settings = empty_settings()
        self.editing_id: str | None = None
        self.dirty = False
        self.prompt_dirty = False
        self.popup_dirty = False
        self.active_tab = "keys"
        self._key_visible = False
        self._loading = False
        self._loading_settings = False
        self._testing = False
        self._closing = False
        self._chosen_popup_image: Path | None = None
        self.test_queue: queue.Queue[tuple[bool, str]] = queue.Queue()

        self._startup_error = ""
        try:
            self.store = load_store(providers=self.providers)
        except StoreError as exc:
            backup = backup_corrupt_store()
            self._startup_error = str(exc)
            if backup:
                self._startup_error += f" Sauvegarde : {backup.name}."
        try:
            self.settings = load_settings()
        except SettingsError as exc:
            backup = backup_corrupt_settings()
            self.settings = empty_settings()
            extra = str(exc)
            if backup:
                extra += f" Sauvegarde : {backup.name}."
            self._startup_error = (self._startup_error + " " + extra).strip()

        self._build_ui()
        self._refresh_list(select_id=self.store.get("activeId"))
        if self.store["keys"]:
            self._load_entry(self.store["keys"][0])
        else:
            self._start_new(form=True)
        self._load_settings_into_ui()
        self._switch_tab("keys", force=True)
        if self._startup_error:
            self._set_status(self._startup_error, "error")
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)

    # -- Interface ---------------------------------------------------------

    def _build_ui(self) -> None:
        root = self.root
        root.title("Apollon — Gestionnaire")
        root.geometry("1040x700")
        root.minsize(940, 630)
        root.configure(bg=C["bg"])

        style = ttk.Style(root)
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass
        style.configure(
            "Apollon.TCombobox",
            fieldbackground=C["field"],
            background=C["field"],
            foreground=C["text"],
            arrowcolor=C["muted"],
            bordercolor=C["border"],
            lightcolor=C["border"],
            darkcolor=C["border"],
            selectbackground=C["gold_bg"],
            selectforeground=C["text"],
            padding=7,
        )
        style.map(
            "Apollon.TCombobox",
            fieldbackground=[("disabled", C["panel"]), ("readonly", C["field"])],
            foreground=[("disabled", C["faint"]), ("readonly", C["text"])],
            selectbackground=[("readonly", C["gold_bg"])],
            selectforeground=[("readonly", C["text"])],
        )

        # Barre supérieure
        header = tk.Frame(root, bg=C["panel"], height=64)
        header.pack(fill="x")
        header.pack_propagate(False)
        tk.Label(
            header,
            text="apollon",
            bg=C["panel"],
            fg=C["text"],
            font=("Segoe UI", 17, "bold"),
        ).pack(side="left", padx=(22, 10), pady=16)
        tk.Label(
            header,
            text="Clés, prompt système et popup du site",
            bg=C["panel"],
            fg=C["muted"],
            font=("Segoe UI", 10),
        ).pack(side="left", pady=16)
        self.header_badge = tk.Label(
            header,
            text="",
            bg=C["gold_bg"],
            fg=C["gold_hi"],
            font=("Segoe UI", 9, "bold"),
            padx=10,
            pady=4,
        )
        self.header_badge.pack(side="right", padx=22)

        tk.Frame(root, bg=C["border"], height=1).pack(fill="x")

        body = tk.Frame(root, bg=C["bg"])
        body.pack(fill="both", expand=True)

        # Colonne latérale
        side = tk.Frame(body, bg=C["panel"], width=300)
        side.pack(side="left", fill="y")
        side.pack_propagate(False)

        side_head = tk.Frame(side, bg=C["panel"])
        side_head.pack(fill="x", padx=18, pady=(18, 8))
        tk.Label(
            side_head,
            text="Connexions",
            bg=C["panel"],
            fg=C["text"],
            font=("Segoe UI", 11, "bold"),
        ).pack(side="left")
        self.side_count = tk.Label(
            side_head,
            text="0",
            bg=C["panel"],
            fg=C["muted"],
            font=("Segoe UI", 10),
        )
        self.side_count.pack(side="right")

        list_wrap = tk.Frame(side, bg=C["panel"])
        list_wrap.pack(fill="both", expand=True, padx=18)
        self.key_list = tk.Listbox(
            list_wrap,
            bg=C["field"],
            fg=C["soft"],
            selectbackground=C["gold_bg"],
            selectforeground=C["gold_hi"],
            highlightthickness=1,
            highlightbackground=C["border"],
            highlightcolor=C["gold"],
            relief="flat",
            borderwidth=0,
            activestyle="none",
            font=("Segoe UI", 10),
            exportselection=False,
        )
        self.key_list.pack(fill="both", expand=True)
        self.key_list.bind("<<ListboxSelect>>", self._on_list_select)

        self.btn_new = self._button(side, "Nouvelle clé", self._on_new, kind="ghost")
        self.btn_new.pack(fill="x", padx=18, pady=(12, 6))
        self.btn_activate = self._button(
            side, "Définir comme clé active", self._on_activate, kind="ghost"
        )
        self.btn_activate.pack(fill="x", padx=18, pady=(0, 6))
        self.btn_delete = self._button(side, "Supprimer", self._on_delete, kind="danger")
        self.btn_delete.pack(fill="x", padx=18, pady=(0, 12))

        tk.Frame(body, bg=C["border"], width=1).pack(side="left", fill="y")

        # Panneau principal
        main = tk.Frame(body, bg=C["bg"])
        main.pack(side="left", fill="both", expand=True)

        self.tab_bar = tk.Frame(main, bg=C["panel"])
        self.tab_bar.pack(fill="x")
        self.tab_buttons: dict[str, tk.Button] = {}
        for key, label in (("keys", "Clés API"), ("prompt", "Prompt système"), ("popup", "Popup")):
            button = tk.Button(
                self.tab_bar,
                text=label,
                command=lambda k=key: self._switch_tab(k),
                bg=C["panel"],
                fg=C["muted"],
                activebackground=C["card"],
                activeforeground=C["text"],
                relief="flat",
                borderwidth=0,
                highlightthickness=0,
                cursor="hand2",
                font=("Segoe UI", 10, "bold"),
                padx=18,
                pady=12,
            )
            button.pack(side="left")
            self.tab_buttons[key] = button
        tk.Frame(main, bg=C["border"], height=1).pack(fill="x")

        self.footer_hint = tk.Label(
            main,
            text="",
            bg=C["panel"],
            fg=C["faint"],
            font=("Segoe UI", 8),
            anchor="w",
            padx=28,
            pady=8,
        )
        self.footer_hint.pack(fill="x", side="bottom")

        self.tab_container = tk.Frame(main, bg=C["bg"])
        self.tab_container.pack(fill="both", expand=True)
        self.tab_container.rowconfigure(0, weight=1)
        self.tab_container.columnconfigure(0, weight=1)
        self.tab_frames: dict[str, tk.Frame] = {}
        for key in ("keys", "prompt", "popup"):
            frame = tk.Frame(self.tab_container, bg=C["bg"])
            frame.grid(row=0, column=0, sticky="nsew")
            self.tab_frames[key] = frame

        self._build_keys_tab(self.tab_frames["keys"])
        self._build_prompt_tab(self.tab_frames["prompt"])
        self._build_popup_tab(self.tab_frames["popup"])

        root.bind("<Control-n>", lambda _event: self._on_new())
        root.bind("<Control-s>", lambda _event: self._on_ctrl_s())

    def _build_keys_tab(self, parent: tk.Frame) -> None:
        form = tk.Frame(parent, bg=C["bg"])
        form.pack(fill="both", expand=True, padx=28, pady=20)
        form.columnconfigure(1, weight=1)

        self.form_title = tk.Label(
            form,
            text="Nouvelle connexion",
            bg=C["bg"],
            fg=C["text"],
            font=("Segoe UI", 16, "bold"),
        )
        self.form_title.grid(row=0, column=0, columnspan=3, sticky="w", pady=(0, 4))
        tk.Label(
            form,
            text="La clé reste sur cet ordinateur et n'est jamais exposée au navigateur.",
            bg=C["bg"],
            fg=C["muted"],
            font=("Segoe UI", 9),
        ).grid(row=1, column=0, columnspan=3, sticky="w", pady=(0, 14))

        def label(text: str, row: int) -> tk.Label:
            widget = tk.Label(
                form,
                text=text,
                bg=C["bg"],
                fg=C["muted"],
                font=("Segoe UI", 9, "bold"),
            )
            widget.grid(row=row, column=0, sticky="w", padx=(0, 16), pady=6)
            return widget

        label("FOURNISSEUR", 2)
        self.provider_var = tk.StringVar()
        self.provider_combo = ttk.Combobox(
            form,
            textvariable=self.provider_var,
            values=[item["label"] for item in self.providers],
            state="readonly",
            style="Apollon.TCombobox",
            font=("Segoe UI", 10),
        )
        self.provider_combo.grid(row=2, column=1, sticky="ew", pady=6)
        self.provider_combo.bind("<<ComboboxSelected>>", self._on_provider_change)
        self.docs_link = tk.Label(
            form,
            text="Obtenir une clé ↗",
            bg=C["bg"],
            fg=C["gold"],
            font=("Segoe UI", 9, "underline"),
            cursor="hand2",
        )
        self.docs_link.grid(row=2, column=2, sticky="e", padx=(12, 0), pady=6)
        self.docs_link.bind("<Button-1>", self._on_open_docs)

        label("NOM DE LA CONNEXION", 3)
        self.name_var = tk.StringVar()
        self.name_entry = self._entry(form, self.name_var)
        self.name_entry.grid(row=3, column=1, columnspan=2, sticky="ew", pady=6)
        self.name_entry.bind("<KeyRelease>", self._mark_dirty)

        label("CLÉ API", 4)
        key_row = tk.Frame(form, bg=C["bg"])
        key_row.grid(row=4, column=1, columnspan=2, sticky="ew", pady=6)
        key_row.columnconfigure(0, weight=1)
        self.key_var = tk.StringVar()
        self.key_entry = self._entry(key_row, self.key_var, show="•")
        self.key_entry.grid(row=0, column=0, sticky="ew")
        self.key_entry.bind("<KeyRelease>", self._mark_dirty)
        self.key_eye = self._button(key_row, "Afficher", self._toggle_key, kind="ghost", compact=True)
        self.key_eye.grid(row=0, column=1, padx=(8, 0))

        label("MODÈLE", 5)
        self.model_var = tk.StringVar()
        self.model_combo = ttk.Combobox(
            form,
            textvariable=self.model_var,
            state="normal",
            style="Apollon.TCombobox",
            font=("Segoe UI", 10),
        )
        self.model_combo.grid(row=5, column=1, columnspan=2, sticky="ew", pady=6)
        self.model_combo.bind("<KeyRelease>", self._mark_dirty)

        label("MODÈLE D'IMAGE", 6)
        self.image_model_var = tk.StringVar()
        self.image_model_combo = ttk.Combobox(
            form,
            textvariable=self.image_model_var,
            state="normal",
            style="Apollon.TCombobox",
            font=("Segoe UI", 10),
        )
        self.image_model_combo.grid(row=6, column=1, columnspan=2, sticky="ew", pady=6)
        self.image_model_combo.bind("<KeyRelease>", self._mark_dirty)

        label("URL DE BASE", 7)
        self.base_var = tk.StringVar()
        self.base_entry = self._entry(form, self.base_var, mono=True)
        self.base_entry.grid(row=7, column=1, columnspan=2, sticky="ew", pady=6)
        self.base_entry.bind("<KeyRelease>", self._mark_dirty)

        actions = tk.Frame(form, bg=C["bg"])
        actions.grid(row=8, column=0, columnspan=3, sticky="w", pady=(14, 6))
        self.btn_test = self._button(actions, "Tester la connexion", self._on_test, kind="ghost")
        self.btn_test.pack(side="left")
        self.btn_save = self._button(actions, "Enregistrer", self._on_save, kind="primary")
        self.btn_save.pack(side="left", padx=(10, 0))

        self.status_label = tk.Label(
            form,
            text="",
            bg=C["bg"],
            fg=C["muted"],
            font=("Segoe UI", 9),
            justify="left",
            anchor="w",
            wraplength=600,
        )
        self.status_label.grid(row=9, column=0, columnspan=3, sticky="ew", pady=(8, 0))

    def _build_prompt_tab(self, parent: tk.Frame) -> None:
        wrap = tk.Frame(parent, bg=C["bg"])
        wrap.pack(fill="both", expand=True, padx=28, pady=20)
        tk.Label(
            wrap,
            text="Prompt système",
            bg=C["bg"],
            fg=C["text"],
            font=("Segoe UI", 16, "bold"),
        ).pack(anchor="w")
        tk.Label(
            wrap,
            text=(
                "Ce texte guide l'IA pour tous les visiteurs du site. Chaque visiteur peut ensuite "
                "l'adapter pour lui-même depuis le bouton « Prompt » du chat."
            ),
            bg=C["bg"],
            fg=C["muted"],
            font=("Segoe UI", 9),
            justify="left",
            wraplength=650,
        ).pack(anchor="w", pady=(4, 12))

        text_wrap = tk.Frame(wrap, bg=C["border"], padx=1, pady=1)
        text_wrap.pack(fill="both", expand=True)
        self.prompt_text = tk.Text(
            text_wrap,
            bg=C["field"],
            fg=C["text"],
            insertbackground=C["gold"],
            selectbackground=C["gold_bg"],
            selectforeground=C["text"],
            relief="flat",
            borderwidth=0,
            wrap="word",
            font=("Segoe UI", 10),
            padx=12,
            pady=10,
            undo=True,
        )
        prompt_scroll = ttk.Scrollbar(text_wrap, orient="vertical", command=self.prompt_text.yview)
        self.prompt_text.configure(yscrollcommand=prompt_scroll.set)
        prompt_scroll.pack(side="right", fill="y")
        self.prompt_text.pack(side="left", fill="both", expand=True)
        self.prompt_text.bind("<<Modified>>", self._on_prompt_modified)

        info_row = tk.Frame(wrap, bg=C["bg"])
        info_row.pack(fill="x", pady=(8, 0))
        self.prompt_count = tk.Label(
            info_row, text="", bg=C["bg"], fg=C["faint"], font=("Segoe UI", 8)
        )
        self.prompt_count.pack(side="left")
        self.btn_reset_prompt = self._button(
            info_row, "Réinitialiser par défaut", self._on_reset_prompt, kind="ghost", compact=True
        )
        self.btn_reset_prompt.pack(side="right")

        actions = tk.Frame(wrap, bg=C["bg"])
        actions.pack(fill="x", pady=(12, 0))
        self.btn_save_prompt = self._button(
            actions, "Enregistrer pour tout le monde", self._on_save_prompt, kind="primary"
        )
        self.btn_save_prompt.pack(side="left")

        self.prompt_status_label = tk.Label(
            wrap,
            text="",
            bg=C["bg"],
            fg=C["muted"],
            font=("Segoe UI", 9),
            justify="left",
            anchor="w",
            wraplength=650,
        )
        self.prompt_status_label.pack(anchor="w", pady=(10, 0))

    def _build_popup_tab(self, parent: tk.Frame) -> None:
        wrap = tk.Frame(parent, bg=C["bg"])
        wrap.pack(fill="both", expand=True, padx=28, pady=18)
        tk.Label(
            wrap,
            text="Popup d'accueil",
            bg=C["bg"],
            fg=C["text"],
            font=("Segoe UI", 16, "bold"),
        ).pack(anchor="w")
        tk.Label(
            wrap,
            text=(
                "Affiché à chaque visite du site : image à gauche, texte à droite, "
                "bouton avec lien en bas à droite."
            ),
            bg=C["bg"],
            fg=C["muted"],
            font=("Segoe UI", 9),
        ).pack(anchor="w", pady=(4, 8))

        self.popup_enabled_var = tk.BooleanVar(value=False)
        self.popup_check = tk.Checkbutton(
            wrap,
            text="Afficher le popup à chaque visite du site",
            variable=self.popup_enabled_var,
            command=self._on_popup_check,
            bg=C["bg"],
            fg=C["text"],
            activebackground=C["bg"],
            activeforeground=C["text"],
            selectcolor=C["field"],
            highlightthickness=0,
            borderwidth=0,
            cursor="hand2",
            font=("Segoe UI", 10, "bold"),
            anchor="w",
        )
        self.popup_check.pack(anchor="w", pady=(0, 8))

        form = tk.Frame(wrap, bg=C["bg"])
        form.pack(fill="both", expand=True)
        form.columnconfigure(1, weight=1)

        def label(text: str, row: int, top: bool = False) -> tk.Label:
            widget = tk.Label(
                form,
                text=text,
                bg=C["bg"],
                fg=C["muted"],
                font=("Segoe UI", 9, "bold"),
            )
            widget.grid(row=row, column=0, sticky="nw" if top else "w", padx=(0, 16), pady=6)
            return widget

        label("TEXTE (À DROITE)", 0, top=True)
        self.popup_text = tk.Text(
            form,
            height=4,
            width=40,
            bg=C["field"],
            fg=C["text"],
            insertbackground=C["gold"],
            selectbackground=C["gold_bg"],
            selectforeground=C["text"],
            relief="flat",
            highlightthickness=1,
            highlightbackground=C["border"],
            highlightcolor=C["gold"],
            wrap="word",
            font=("Segoe UI", 10),
            padx=10,
            pady=8,
        )
        self.popup_text.grid(row=0, column=1, sticky="ew", pady=6)
        self.popup_text.bind("<<Modified>>", self._on_popup_text_modified)

        label("IMAGE (À GAUCHE)", 1)
        image_row = tk.Frame(form, bg=C["bg"])
        image_row.grid(row=1, column=1, sticky="ew", pady=6)
        image_row.columnconfigure(0, weight=1)
        self.popup_image_var = tk.StringVar()
        self.popup_image_entry = self._entry(image_row, self.popup_image_var)
        self.popup_image_entry.grid(row=0, column=0, sticky="ew")
        self.btn_choose_image = self._button(
            image_row, "Choisir…", self._on_choose_popup_image, kind="ghost", compact=True
        )
        self.btn_choose_image.grid(row=0, column=1, padx=(8, 0))
        self.btn_remove_image = self._button(
            image_row, "Retirer", self._on_remove_popup_image, kind="ghost", compact=True
        )
        self.btn_remove_image.grid(row=0, column=2, padx=(6, 0))

        self.popup_image_info = tk.Label(
            form,
            text="",
            bg=C["bg"],
            fg=C["faint"],
            font=("Segoe UI", 8),
            anchor="w",
            justify="left",
        )
        self.popup_image_info.grid(row=2, column=1, sticky="ew", pady=(0, 2))

        label("TEXTE DU BOUTON", 3)
        self.popup_button_label_var = tk.StringVar()
        self.popup_button_label_entry = self._entry(form, self.popup_button_label_var)
        self.popup_button_label_entry.grid(row=3, column=1, sticky="ew", pady=6)

        label("LIEN DU BOUTON", 4)
        self.popup_button_url_var = tk.StringVar()
        self.popup_button_url_entry = self._entry(form, self.popup_button_url_var)
        self.popup_button_url_entry.grid(row=4, column=1, sticky="ew", pady=6)

        for entry in (self.popup_image_entry, self.popup_button_label_entry, self.popup_button_url_entry):
            entry.bind("<KeyRelease>", self._on_popup_field_changed, add="+")

        actions = tk.Frame(wrap, bg=C["bg"])
        actions.pack(fill="x", pady=(8, 0))
        self.btn_save_popup = self._button(
            actions, "Enregistrer le popup", self._on_save_popup, kind="primary"
        )
        self.btn_save_popup.pack(side="left")

        self.popup_status_label = tk.Label(
            wrap,
            text="",
            bg=C["bg"],
            fg=C["muted"],
            font=("Segoe UI", 9),
            justify="left",
            anchor="w",
            wraplength=650,
        )
        self.popup_status_label.pack(anchor="w", pady=(8, 0))

    def _entry(
        self,
        parent: tk.Misc,
        variable: tk.StringVar,
        show: str = "",
        mono: bool = False,
    ) -> tk.Entry:
        entry = tk.Entry(
            parent,
            textvariable=variable,
            show=show,
            bg=C["field"],
            fg=C["text"],
            insertbackground=C["gold"],
            relief="flat",
            highlightthickness=1,
            highlightbackground=C["border"],
            highlightcolor=C["gold"],
            font=("Consolas", 10) if mono else ("Segoe UI", 10),
        )
        entry.configure(width=36)
        return entry

    def _button(
        self,
        parent: tk.Misc,
        text: str,
        command: Any,
        kind: str = "ghost",
        compact: bool = False,
    ) -> tk.Button:
        palette = {
            "primary": (C["gold"], C["ink"], C["gold_hover"]),
            "ghost": (C["panel"], C["soft"], C["card"]),
            "danger": (C["panel"], C["danger"], "#241417"),
        }[kind]
        button = tk.Button(
            parent,
            text=text,
            command=command,
            bg=palette[0],
            fg=palette[1],
            activebackground=palette[2],
            activeforeground=palette[1],
            relief="flat",
            borderwidth=0,
            highlightthickness=1,
            highlightbackground=C["border"] if kind != "primary" else C["gold"],
            cursor="hand2",
            font=("Segoe UI", 9 if compact else 10, "bold"),
            padx=10 if compact else 14,
            pady=4 if compact else 8,
        )
        return button

    # -- Aides -------------------------------------------------------------

    def _current_provider(self) -> dict[str, Any] | None:
        return self.provider_by_label.get(self.provider_var.get())

    def _mark_dirty(self, _event: Any = None) -> None:
        if self._loading:
            return
        if not self.dirty:
            self.dirty = True

    def _set_status(self, message: str, kind: str = "info") -> None:
        colors = {"info": C["soft"], "success": C["success"], "error": C["danger"]}
        self.status_label.configure(text=message, fg=colors.get(kind, C["soft"]))

    @staticmethod
    def _set_tab_message(label: tk.Label, message: str, kind: str = "info") -> None:
        colors = {"info": C["soft"], "success": C["success"], "error": C["danger"]}
        label.configure(text=message, fg=colors.get(kind, C["soft"]))

    def _update_header_badge(self) -> None:
        active = next(
            (key for key in self.store["keys"] if key["id"] == self.store.get("activeId")),
            None,
        )
        if active:
            self.header_badge.configure(text=f"Clé active : {active['name']}")
        else:
            self.header_badge.configure(text="Aucune clé active")

    def _update_provider_extras(self, provider: dict[str, Any]) -> None:
        if provider.get("docsUrl"):
            self.docs_link.configure(text="Obtenir une clé ↗", fg=C["gold"])
        else:
            self.docs_link.configure(text="", fg=C["muted"])

    def _update_image_model_state(self, provider: dict[str, Any]) -> None:
        if str(provider.get("protocol") or "openai") == "anthropic":
            self.image_model_var.set("")
            self.image_model_combo.configure(state="disabled")
        else:
            self.image_model_combo.configure(state="normal")

    def _refresh_list(self, select_id: str | None = None) -> None:
        self.key_list.delete(0, "end")
        active_id = self.store.get("activeId")
        for entry in self.store["keys"]:
            prefix = "● " if entry["id"] == active_id else "   "
            self.key_list.insert("end", f"{prefix}{entry['name']} — {entry['model'] or 'modèle non défini'}")
        self.side_count.configure(text=str(len(self.store["keys"])))
        if select_id:
            for index, entry in enumerate(self.store["keys"]):
                if entry["id"] == select_id:
                    self.key_list.selection_clear(0, "end")
                    self.key_list.selection_set(index)
                    self.key_list.see(index)
                    break
        has_selection = self.editing_id is not None
        self.btn_activate.configure(state="normal" if has_selection else "disabled")
        self.btn_delete.configure(state="normal" if has_selection else "disabled")
        self._update_header_badge()

    # -- Onglets -----------------------------------------------------------

    def _switch_tab(self, key: str, force: bool = False) -> bool:
        if key == self.active_tab and not force:
            return True
        if not force and self.active_tab == "prompt" and self.prompt_dirty:
            if not self._confirm_discard_settings("prompt"):
                return False
            self._reload_prompt_from_settings()
        if not force and self.active_tab == "popup" and self.popup_dirty:
            if not self._confirm_discard_settings("popup"):
                return False
            self._reload_popup_from_settings()
        self.active_tab = key
        self.tab_frames[key].tkraise()
        for name, button in self.tab_buttons.items():
            active = name == key
            button.configure(
                bg=C["card"] if active else C["panel"],
                fg=C["gold_hi"] if active else C["muted"],
            )
        hints = {
            "keys": "Ctrl+N : nouvelle clé   ·   Ctrl+S : enregistrer",
            "prompt": "Ctrl+S : enregistrer le prompt pour tout le monde",
            "popup": "Ctrl+S : enregistrer le popup",
        }
        self.footer_hint.configure(text=hints.get(key, ""))
        return True

    def _go_to_keys_tab(self) -> bool:
        return self._switch_tab("keys")

    def _on_ctrl_s(self) -> None:
        if self.active_tab == "prompt":
            self._on_save_prompt()
        elif self.active_tab == "popup":
            self._on_save_popup()
        else:
            self._on_save()

    # -- Réglages : chargement et événements -------------------------------

    def _load_settings_into_ui(self) -> None:
        self._reload_prompt_from_settings()
        self._reload_popup_from_settings()

    def _reload_prompt_from_settings(self) -> None:
        self._loading_settings = True
        try:
            self.prompt_text.delete("1.0", "end")
            self.prompt_text.insert("1.0", str(self.settings.get("systemPrompt") or ""))
            self.prompt_text.edit_modified(False)
            self._update_prompt_count()
            self._set_tab_message(self.prompt_status_label, "")
        finally:
            self._loading_settings = False
            self.prompt_dirty = False

    def _reload_popup_from_settings(self) -> None:
        self._loading_settings = True
        try:
            popup = self.settings.get("popup") or _default_popup()
            self.popup_enabled_var.set(bool(popup.get("enabled")))
            self.popup_text.delete("1.0", "end")
            self.popup_text.insert("1.0", str(popup.get("text") or ""))
            self.popup_text.edit_modified(False)
            self.popup_image_var.set(str(popup.get("image") or ""))
            self.popup_button_label_var.set(str(popup.get("buttonLabel") or ""))
            self.popup_button_url_var.set(str(popup.get("buttonUrl") or ""))
            self._chosen_popup_image = None
            self._update_popup_image_info()
            self._set_tab_message(self.popup_status_label, "")
        finally:
            self._loading_settings = False
            self.popup_dirty = False

    def _update_prompt_count(self) -> None:
        length = len(self.prompt_text.get("1.0", "end-1c"))
        self.prompt_count.configure(
            text=f"{length} / {MAX_SYSTEM_PROMPT_CHARS} caractères",
            fg=C["danger"] if length > MAX_SYSTEM_PROMPT_CHARS else C["faint"],
        )

    def _on_prompt_modified(self, _event: Any = None) -> None:
        if not self.prompt_text.edit_modified():
            return
        if not self._loading_settings:
            self.prompt_dirty = True
        self.prompt_text.edit_modified(False)
        self._update_prompt_count()

    def _on_popup_text_modified(self, _event: Any = None) -> None:
        if not self.popup_text.edit_modified():
            return
        if not self._loading_settings:
            self.popup_dirty = True
        self.popup_text.edit_modified(False)

    def _on_popup_check(self) -> None:
        if self._loading_settings:
            return
        self.popup_dirty = True

    def _on_popup_field_changed(self, _event: Any = None) -> None:
        if self._loading_settings:
            return
        self.popup_dirty = True
        self._update_popup_image_info()

    def _update_popup_image_info(self) -> None:
        value = self.popup_image_var.get().strip()
        if value == "/api/popup-image":
            if self._chosen_popup_image is not None:
                text = f"Fichier choisi : {self._chosen_popup_image.name} (enregistré avec le popup)."
                color = C["gold_hi"]
            else:
                existing = find_popup_image()
                if existing:
                    text = f"Image locale : {existing.name}"
                    color = C["faint"]
                else:
                    text = "Aucune image locale enregistrée. Choisissez un fichier."
                    color = C["danger"]
        elif value:
            if is_http_url(value):
                text = "Image externe (URL)."
                color = C["faint"]
            else:
                text = "URL d'image invalide : utilisez http:// ou https://, ou choisissez un fichier."
                color = C["danger"]
        else:
            text = "Aucune image (le texte prendra toute la largeur)."
            color = C["faint"]
        self.popup_image_info.configure(text=text, fg=color)

    # -- Formulaire clé ----------------------------------------------------

    def _fill_provider_defaults(self, provider: dict[str, Any]) -> None:
        self.model_var.set(provider.get("defaultModel") or "")
        self.base_var.set(provider.get("baseUrl") or "")
        self.model_combo.configure(values=list(provider.get("models") or []))
        self.image_model_combo.configure(values=list(provider.get("imageModels") or []))
        self.image_model_var.set(provider.get("defaultImageModel") or "")
        self._update_image_model_state(provider)
        self._update_provider_extras(provider)

    def _load_entry(self, entry: dict[str, Any] | None) -> None:
        self._loading = True
        try:
            if entry is None:
                self.editing_id = None
                self.form_title.configure(text="Nouvelle connexion")
                self.provider_var.set(self.providers[0]["label"])
                self.name_var.set("")
                self.key_var.set("")
                self._key_visible = False
                self.key_entry.configure(show="•")
                self.key_eye.configure(text="Afficher")
                self._fill_provider_defaults(self.providers[0])
            else:
                self.editing_id = entry["id"]
                label = next(
                    (item["label"] for item in self.providers if item["id"] == entry["provider"]),
                    entry["provider"],
                )
                self.form_title.configure(text="Modifier la connexion")
                self.provider_var.set(label)
                self.name_var.set(entry["name"])
                self.key_var.set(entry["apiKey"])
                self._key_visible = False
                self.key_entry.configure(show="•")
                self.key_eye.configure(text="Afficher")
                provider = self._current_provider()
                if provider:
                    self.model_combo.configure(values=list(provider.get("models") or []))
                    self.image_model_combo.configure(values=list(provider.get("imageModels") or []))
                    self._update_provider_extras(provider)
                    self._update_image_model_state(provider)
                self.model_var.set(entry["model"])
                self.image_model_var.set(entry.get("imageModel") or "")
                self.base_var.set(entry["baseUrl"])
        finally:
            self._loading = False
        self.dirty = False
        self._refresh_list(select_id=entry["id"] if entry else None)

    def _start_new(self, form: bool = True) -> None:
        self._load_entry(None)
        if form:
            self.key_entry.focus_set()
            self._set_status(
                "Nouvelle connexion : choisissez un fournisseur et collez votre clé API.", "info"
            )

    # -- Événements clés ---------------------------------------------------

    def _on_provider_change(self, _event: Any = None) -> None:
        provider = self._current_provider()
        if provider is None:
            return
        self._loading = True
        try:
            self._fill_provider_defaults(provider)
        finally:
            self._loading = False
        self._mark_dirty()

    def _on_open_docs(self, _event: Any = None) -> None:
        provider = self._current_provider()
        if provider and provider.get("docsUrl"):
            try:
                webbrowser.open(provider["docsUrl"])
            except Exception:  # noqa: BLE001
                self._set_status("Impossible d'ouvrir le navigateur.", "error")

    def _on_list_select(self, _event: Any = None) -> None:
        selection = self.key_list.curselection()
        if not selection:
            return
        index = selection[0]
        if index < 0 or index >= len(self.store["keys"]):
            return
        entry = self.store["keys"][index]
        if self.active_tab != "keys" and not self._go_to_keys_tab():
            self._refresh_list(select_id=self.editing_id)
            return
        if entry["id"] == self.editing_id and not self.dirty:
            return
        if self.dirty and not self._confirm_discard():
            self._refresh_list(select_id=self.editing_id)
            return
        self._load_entry(entry)
        self._set_status(f"Connexion « {entry['name']} » sélectionnée.", "info")

    def _toggle_key(self) -> None:
        self._key_visible = not self._key_visible
        self.key_entry.configure(show="" if self._key_visible else "•")
        self.key_eye.configure(text="Masquer" if self._key_visible else "Afficher")

    def _confirm_discard(self) -> bool:
        if not self.dirty:
            return True
        return bool(
            messagebox.askyesno(
                "Modifications non enregistrées",
                "Les modifications de cette connexion ne sont pas enregistrées.\n\n"
                "Voulez-vous les abandonner ?",
                parent=self.root,
                icon="warning",
                default=messagebox.NO,
            )
        )

    def _confirm_discard_settings(self, which: str) -> bool:
        label = "prompt système" if which == "prompt" else "popup"
        return bool(
            messagebox.askyesno(
                "Modifications non enregistrées",
                f"Les modifications du {label} ne sont pas enregistrées.\n\n"
                "Voulez-vous les abandonner ?",
                parent=self.root,
                icon="warning",
                default=messagebox.NO,
            )
        )

    def _on_new(self) -> None:
        if not self._go_to_keys_tab():
            return
        if not self._confirm_discard():
            return
        self._start_new(form=True)

    def _on_save(self) -> None:
        provider = self._current_provider()
        if provider is None:
            self._set_status("Choisissez un fournisseur dans la liste.", "error")
            self.provider_combo.focus_set()
            return

        name = self.name_var.get().strip() or provider["label"]
        api_key = self.key_var.get().strip()
        model = self.model_var.get().strip() or str(provider.get("defaultModel") or "")
        base_url = normalize_base_url(self.base_var.get() or provider.get("baseUrl") or "")
        if str(provider.get("protocol") or "openai") == "anthropic":
            image_model = ""
        else:
            image_model = self.image_model_var.get().strip() or str(
                provider.get("defaultImageModel") or ""
            ).strip()

        if not api_key:
            self._set_status("Collez votre clé API avant d'enregistrer.", "error")
            self.key_entry.focus_set()
            return
        if not model:
            self._set_status("Indiquez le modèle à utiliser.", "error")
            self.model_combo.focus_set()
            return
        url_error = validate_base_url(
            base_url, required=provider["id"] == "custom" or not provider.get("baseUrl")
        )
        if url_error:
            self._set_status(url_error, "error")
            self.base_entry.focus_set()
            return

        now = now_iso()
        if self.editing_id:
            entry = next(
                (key for key in self.store["keys"] if key["id"] == self.editing_id),
                None,
            )
            if entry is None:
                self._set_status("Cette connexion n'existe plus. Créez-en une nouvelle.", "error")
                return
            entry.update(
                {
                    "name": name,
                    "provider": provider["id"],
                    "apiKey": api_key,
                    "model": model,
                    "imageModel": image_model,
                    "baseUrl": base_url,
                    "updatedAt": now,
                }
            )
            entry.setdefault("createdAt", now)
        else:
            entry = {
                "id": f"key-{uuid.uuid4().hex[:12]}",
                "name": name,
                "provider": provider["id"],
                "apiKey": api_key,
                "model": model,
                "imageModel": image_model,
                "baseUrl": base_url,
                "createdAt": now,
                "updatedAt": now,
            }
            self.store["keys"].append(entry)
            self.editing_id = entry["id"]
            if not self.store.get("activeId"):
                self.store["activeId"] = entry["id"]

        try:
            save_store(self.store)
        except StoreError as exc:
            self._set_status(str(exc), "error")
            return

        self.dirty = False
        self.form_title.configure(text="Modifier la connexion")
        self._refresh_list(select_id=entry["id"])
        self._set_status(
            f"Connexion « {entry['name']} » enregistrée. Le site la lit automatiquement.",
            "success",
        )

    def _on_activate(self) -> None:
        if not self._go_to_keys_tab():
            return
        if not self.editing_id:
            self._set_status("Enregistrez d'abord la clé pour l'activer.", "error")
            return
        if not any(key["id"] == self.editing_id for key in self.store["keys"]):
            self._set_status("Cette connexion n'est pas encore enregistrée.", "error")
            return
        self.store["activeId"] = self.editing_id
        try:
            save_store(self.store)
        except StoreError as exc:
            self._set_status(str(exc), "error")
            return
        self._refresh_list(select_id=self.editing_id)
        active = next((key for key in self.store["keys"] if key["id"] == self.editing_id), None)
        self._set_status(
            f"« {active['name'] if active else 'Connexion'} » est maintenant la clé active du site.",
            "success",
        )

    def _on_delete(self) -> None:
        if not self._go_to_keys_tab():
            return
        if not self.editing_id:
            return
        entry = next((key for key in self.store["keys"] if key["id"] == self.editing_id), None)
        if entry is None:
            return
        if not messagebox.askyesno(
            "Supprimer la clé",
            f"Supprimer définitivement la connexion « {entry['name']} » ?",
            parent=self.root,
            icon="warning",
            default=messagebox.NO,
        ):
            return
        self.store["keys"] = [key for key in self.store["keys"] if key["id"] != entry["id"]]
        if self.store.get("activeId") == entry["id"]:
            self.store["activeId"] = self.store["keys"][0]["id"] if self.store["keys"] else None
        try:
            save_store(self.store)
        except StoreError as exc:
            self._set_status(str(exc), "error")
            return
        self.dirty = False
        if self.store["keys"]:
            self._load_entry(self.store["keys"][0])
        else:
            self._load_entry(None)
        self._set_status(f"Connexion « {entry['name']} » supprimée.", "info")

    # -- Réglages : prompt et popup ----------------------------------------

    def _on_reset_prompt(self) -> None:
        default = load_default_settings()["systemPrompt"]
        self._loading_settings = True
        try:
            self.prompt_text.delete("1.0", "end")
            self.prompt_text.insert("1.0", default)
            self.prompt_text.edit_modified(False)
            self._update_prompt_count()
        finally:
            self._loading_settings = False
        self.prompt_dirty = True
        self._set_tab_message(
            self.prompt_status_label,
            "Prompt par défaut chargé. Enregistrez pour l'appliquer à tout le monde.",
            "info",
        )

    def _on_save_prompt(self) -> None:
        prompt = self.prompt_text.get("1.0", "end-1c").strip()
        if not prompt:
            self._set_tab_message(
                self.prompt_status_label, "Le prompt système ne peut pas être vide.", "error"
            )
            self.prompt_text.focus_set()
            return
        if len(prompt) > MAX_SYSTEM_PROMPT_CHARS:
            self._set_tab_message(
                self.prompt_status_label,
                f"Le prompt système est trop long ({MAX_SYSTEM_PROMPT_CHARS} caractères maximum).",
                "error",
            )
            return
        previous = self.settings.get("systemPrompt")
        self.settings["systemPrompt"] = prompt
        try:
            save_settings(self.settings)
        except SettingsError as exc:
            self.settings["systemPrompt"] = previous
            self._set_tab_message(self.prompt_status_label, str(exc), "error")
            return
        self.prompt_dirty = False
        self._set_tab_message(
            self.prompt_status_label,
            "Prompt système enregistré. Il s'applique à tous les visiteurs du site.",
            "success",
        )

    def _on_choose_popup_image(self) -> None:
        chosen = filedialog.askopenfilename(
            parent=self.root,
            title="Choisir l'image du popup",
            filetypes=[
                ("Images", "*.png *.jpg *.jpeg *.gif *.webp *.avif"),
                ("Tous les fichiers", "*.*"),
            ],
        )
        if not chosen:
            return
        path = Path(chosen)
        if popup_image_extension(path.name) is None:
            self._set_tab_message(
                self.popup_status_label,
                "Format d'image non pris en charge. Utilisez PNG, JPG, GIF, WebP ou AVIF.",
                "error",
            )
            return
        try:
            if not path.is_file():
                raise SettingsError("Le fichier choisi est introuvable.")
            if path.stat().st_size > MAX_POPUP_IMAGE_BYTES:
                raise SettingsError("L'image est trop volumineuse (10 Mo maximum).")
        except (OSError, SettingsError) as exc:
            self._set_tab_message(self.popup_status_label, str(exc), "error")
            return
        self._chosen_popup_image = path
        self.popup_image_var.set("/api/popup-image")
        self.popup_dirty = True
        self._update_popup_image_info()
        self._set_tab_message(
            self.popup_status_label,
            "Image choisie. Enregistrez le popup pour l'appliquer.",
            "info",
        )

    def _on_remove_popup_image(self) -> None:
        self._chosen_popup_image = None
        self.popup_image_var.set("")
        self.popup_dirty = True
        self._update_popup_image_info()
        self._set_tab_message(
            self.popup_status_label,
            "Image retirée. Enregistrez le popup pour appliquer.",
            "info",
        )

    def _on_save_popup(self) -> None:
        enabled = bool(self.popup_enabled_var.get())
        text_value = self.popup_text.get("1.0", "end-1c").strip()
        image_value = self.popup_image_var.get().strip()
        button_label = self.popup_button_label_var.get().strip()
        button_url = self.popup_button_url_var.get().strip()

        if image_value.startswith("/api/popup-image"):
            image_value = "/api/popup-image"
        if len(text_value) > MAX_POPUP_TEXT_CHARS:
            self._set_tab_message(
                self.popup_status_label,
                f"Le texte du popup est trop long ({MAX_POPUP_TEXT_CHARS} caractères maximum).",
                "error",
            )
            return
        if len(button_label) > MAX_BUTTON_LABEL_CHARS:
            self._set_tab_message(
                self.popup_status_label,
                f"Le texte du bouton est trop long ({MAX_BUTTON_LABEL_CHARS} caractères maximum).",
                "error",
            )
            return
        if image_value and image_value != "/api/popup-image" and not is_http_url(image_value):
            self._set_tab_message(
                self.popup_status_label,
                "L'image du popup doit être une URL http:// ou https://, ou un fichier choisi.",
                "error",
            )
            return
        if image_value == "/api/popup-image" and self._chosen_popup_image is None and find_popup_image() is None:
            self._set_tab_message(
                self.popup_status_label,
                "Choisissez un fichier image ou indiquez une URL d'image.",
                "error",
            )
            return
        if button_url:
            url_error = validate_http_url(button_url, "Le lien du bouton", required=True)
            if url_error:
                self._set_tab_message(self.popup_status_label, url_error, "error")
                self.popup_button_url_entry.focus_set()
                return
        if button_label and not button_url:
            self._set_tab_message(
                self.popup_status_label, "Ajoutez un lien pour le bouton du popup.", "error"
            )
            self.popup_button_url_entry.focus_set()
            return
        if enabled and not text_value and not image_value and not button_url:
            self._set_tab_message(
                self.popup_status_label,
                "Ajoutez au moins un texte, une image ou un bouton avant d'activer le popup.",
                "error",
            )
            return

        previous_popup = dict(self.settings.get("popup") or _default_popup())
        new_popup = {
            "enabled": enabled,
            "text": text_value,
            "image": image_value,
            "buttonLabel": button_label,
            "buttonUrl": button_url,
        }
        try:
            if image_value == "/api/popup-image":
                if self._chosen_popup_image is not None:
                    save_popup_image(self._chosen_popup_image)
            else:
                remove_popup_image()
        except SettingsError as exc:
            self._set_tab_message(self.popup_status_label, str(exc), "error")
            return

        self.settings["popup"] = new_popup
        try:
            save_settings(self.settings)
        except SettingsError as exc:
            self.settings["popup"] = previous_popup
            self._set_tab_message(self.popup_status_label, str(exc), "error")
            return

        self._chosen_popup_image = None
        self.popup_dirty = False
        self._update_popup_image_info()
        self._set_tab_message(
            self.popup_status_label,
            "Popup enregistré. Il s'affichera à chaque visite du site."
            if enabled
            else "Réglages enregistrés. Le popup est masqué.",
            "success",
        )

    # -- Test de connexion -------------------------------------------------

    def _on_test(self) -> None:
        if self._testing:
            return
        provider = self._current_provider()
        if provider is None:
            self._set_status("Choisissez un fournisseur dans la liste.", "error")
            return
        api_key = self.key_var.get().strip()
        if not api_key:
            self._set_status("Collez votre clé API avant de tester la connexion.", "error")
            self.key_entry.focus_set()
            return
        base_url = normalize_base_url(self.base_var.get() or provider.get("baseUrl") or "")
        url_error = validate_base_url(
            base_url, required=provider["id"] == "custom" or not provider.get("baseUrl")
        )
        if url_error:
            self._set_status(url_error, "error")
            return

        self._testing = True
        self.btn_test.configure(state="disabled", text="Test en cours…")
        self._set_status("Test de la connexion…", "info")
        model = self.model_var.get().strip()

        def worker() -> None:
            result = test_connection(provider, api_key, model, base_url)
            self.test_queue.put(result)

        threading.Thread(target=worker, daemon=True).start()
        self.root.after(100, self._poll_test)

    def _poll_test(self) -> None:
        if self._closing:
            return
        try:
            ok, message = self.test_queue.get_nowait()
        except queue.Empty:
            self.root.after(100, self._poll_test)
            return
        self._testing = False
        self.btn_test.configure(state="normal", text="Tester la connexion")
        self._set_status(
            ("Connexion réussie : " if ok else "Échec du test : ") + message,
            "success" if ok else "error",
        )

    def _on_close(self) -> None:
        if self.dirty and not self._confirm_discard():
            return
        if self.prompt_dirty and not self._confirm_discard_settings("prompt"):
            return
        if self.popup_dirty and not self._confirm_discard_settings("popup"):
            return
        self._closing = True
        self.root.destroy()


# ---------------------------------------------------------------------------
# Ligne de commande
# ---------------------------------------------------------------------------


def cli_list() -> int:
    try:
        store = load_store()
    except StoreError as exc:
        print(f"ERREUR — {exc}", file=sys.stderr)
        return 1
    if not store["keys"]:
        print("Aucune clé enregistrée.")
        return 0
    active_id = store.get("activeId")
    for entry in store["keys"]:
        marker = "*" if entry["id"] == active_id else " "
        print(
            f"{marker} {entry['name']} | {entry['provider']} | {entry['model']} | {mask_key(entry['apiKey'])}"
        )
    return 0


def cli_check() -> int:
    try:
        store = load_store()
    except StoreError as exc:
        print(f"ERREUR — {exc}", file=sys.stderr)
        return 1
    try:
        settings = load_settings()
    except SettingsError as exc:
        print(f"ERREUR — réglages : {exc}", file=sys.stderr)
        return 1
    active_id = store.get("activeId")
    if active_id and not any(key["id"] == active_id for key in store["keys"]):
        print("ERREUR — la clé active est incohérente.", file=sys.stderr)
        return 1
    print(f"OK — {len(store['keys'])} clé(s) valide(s) dans {DATA_FILE}.")
    popup_state = "activé" if settings["popup"]["enabled"] else "désactivé"
    print(f"OK — réglages valides dans {SETTINGS_FILE} (popup {popup_state}).")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Gestionnaire local pour Apollon.")
    parser.add_argument("--list", action="store_true", help="Affiche les clés enregistrées (masquées).")
    parser.add_argument("--check", action="store_true", help="Vérifie les clés et les réglages.")
    args = parser.parse_args(argv)

    if args.list:
        return cli_list()
    if args.check:
        return cli_check()

    root = tk.Tk()
    KeyManager(root)
    root.mainloop()
    return 0


if __name__ == "__main__":
    sys.exit(main())
