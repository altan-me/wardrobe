import { useEffect, useRef, useState } from "react";
import { Check, MagnifyingGlassPlus, Trash, X } from "@phosphor-icons/react";
import { ImageLightbox } from "./import-flow.jsx";
import "./outfits.css";

function Collage({ pieces, className = "" }) {
  return (
    <div className={`outfit-collage ${className}`} data-count={Math.min(pieces.length, 4)}>
      {pieces.slice(0, 4).map((piece) => <img key={piece.id} src={piece.image} alt={piece.name} loading="lazy" decoding="async" />)}
    </div>
  );
}

export function OutfitGalleryItem({ outfit, pieces, onOpen }) {
  return (
    <button type="button" className="outfit-card" onClick={() => onOpen(outfit.id)} aria-label={`Open outfit ${outfit.name}`}>
      <div className="outfit-card__media">
        {outfit.modeledImage ? <img className="outfit-card__photo" src={outfit.modeledImage} alt={outfit.name} loading="lazy" decoding="async" /> : <Collage pieces={pieces} />}
        {outfit.status === "generating" && <span className="outfit-badge">Generating…</span>}
        {outfit.status === "failed" && <span className="outfit-badge outfit-badge--error">Generation failed</span>}
      </div>
      <div className="outfit-card__meta">
        <strong>{outfit.name || "Untitled outfit"}</strong>
        <small>{pieces.length} {pieces.length === 1 ? "piece" : "pieces"}</small>
      </div>
    </button>
  );
}

export function OutfitSelectionBar({ count, name, onNameChange, busy, error, onCancel, onSave, onSaveAndGenerate }) {
  const invalidCount = count < 2 || count > 8;
  return (
    <div className="outfit-selection-bar" role="region" aria-label="Build an outfit">
      <div className="outfit-selection-info">
        <strong>{count} selected</strong>
        <span>{invalidCount ? "Select between 2 and 8 pieces from any categories (Tops, Bottoms, Shoes…). Click a piece to add or remove it." : "Ready to save — or also generate a modeled photo of you wearing it."}</span>
      </div>
      <div className="outfit-selection-controls">
        <input className="outfit-name-input" type="text" maxLength={120} value={name} onChange={(event) => onNameChange(event.target.value)} placeholder="Outfit name (e.g. Weekend casual)" aria-label="Outfit name" disabled={busy} />
        <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="secondary-button" onClick={onSaveAndGenerate} disabled={busy || invalidCount}>Save & generate photo</button>
        <button type="button" className="primary-button" onClick={onSave} disabled={busy || invalidCount}><Check size={15} weight="bold" /> Save outfit</button>
      </div>
      {error && <p className="outfit-inline-error" role="alert">{error}</p>}
    </div>
  );
}

export function OutfitViewer({ outfit, pieces, onClose, onSave, onDelete, onGenerate }) {
  const [name, setName] = useState(outfit.name || "");
  const [note, setNote] = useState(outfit.note || "");
  const [regenPrompt, setRegenPrompt] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [modeledZoom, setModeledZoom] = useState(false);
  const [busyLocal, setBusyLocal] = useState(false);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const dirty = name.trim() !== (outfit.name || "") || note.trim() !== (outfit.note || "");
  const generating = outfit.status === "generating";

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === "Escape") onCloseRef.current(); };
    document.addEventListener("keydown", onKeyDown);
    document.body.classList.add("viewer-open");
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.classList.remove("viewer-open");
    };
  }, []);

  const saveDetails = async () => {
    if (!dirty) return true;
    setBusyLocal(true);
    const error = await onSave(outfit.id, { name: name.trim(), note: note.trim() });
    setBusyLocal(false);
    if (error) { setStatusMsg(error); return false; }
    setStatusMsg("Changes saved.");
    return true;
  };

  const handleGenerate = async () => {
    setStatusMsg("");
    if (!(await saveDetails())) return;
    setBusyLocal(true);
    const error = await onGenerate(outfit.id, regenPrompt.trim());
    setBusyLocal(false);
    if (error) setStatusMsg(error);
    else setRegenPrompt("");
  };

  const handleDelete = async () => {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusyLocal(true);
    const error = await onDelete(outfit.id);
    if (error) { setBusyLocal(false); setStatusMsg(error); setConfirmDelete(false); }
  };

  return (
    <>
    <div className="viewer-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="viewer-entry outfit-viewer-entry">
        <aside className="viewer outfit-viewer" role="dialog" aria-modal="true" aria-label={`Outfit ${outfit.name || ""}`}>
          <button className="viewer-icon-close" type="button" onClick={onClose} aria-label="Close outfit" ref={closeRef}><X size={24} weight="light" aria-hidden="true" /></button>

          <div className="outfit-viewer-content">
            <div className="outfit-viewer-heading">
              <p className="piece-count">Outfit</p>
              <h2>{outfit.name || "Untitled outfit"}</h2>
            </div>

            {outfit.modeledImage
              ? (
                <button type="button" className="outfit-photo-zoom" onClick={() => setModeledZoom(true)} aria-label="Enlarge modeled image" title="Click to enlarge">
                  <img className="outfit-viewer-photo" src={outfit.modeledImage} alt={`Modeled look for ${outfit.name}`} />
                  <span className="photo-zoom-hint"><MagnifyingGlassPlus size={13} aria-hidden="true" /> Click to enlarge</span>
                </button>
              )
              : <div className="outfit-viewer-preview-empty"><Collage pieces={pieces} className="outfit-collage--large" /><p>No modeled photo yet. Save this idea as is, or generate a photo of yourself wearing it below.</p></div>}

            {statusMsg && <p className={`outfit-status-banner${statusMsg === "Changes saved." ? "" : " is-error"}`} role="status">{statusMsg}</p>}
            {!statusMsg && generating && <p className="outfit-status-banner" role="status">Generating your modeled look… this can take 30–90 seconds.</p>}
            {!statusMsg && !generating && outfit.status === "failed" && outfit.error && <p className="outfit-status-banner is-error" role="alert">{outfit.error}</p>}

            <div className="outfit-fields">
              <label className="field"><span>Outfit name</span><input type="text" maxLength={120} value={name} onChange={(event) => { setName(event.target.value); setStatusMsg(""); }} /></label>
              <label className="field"><span>Notes / occasion (optional)</span><input type="text" maxLength={500} value={note} placeholder="e.g. Smart casual dinner, travel" onChange={(event) => { setNote(event.target.value); setStatusMsg(""); }} /></label>
            </div>

            <div className="outfit-pieces-section">
              <span className="outfit-section-label">Pieces in this outfit ({pieces.length})</span>
              <div className="outfit-pieces-grid">
                {pieces.map((piece) => (
                  <div className="outfit-piece" key={piece.id}>
                    <img src={piece.image} alt={piece.name} loading="lazy" />
                    <span>{piece.name}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="outfit-generate-section">
              <label className="field"><span>Image direction (optional)</span><input type="text" maxLength={500} value={regenPrompt} placeholder="e.g. city street, relaxed pose, natural daylight" onChange={(event) => setRegenPrompt(event.target.value)} /></label>
              <button type="button" className="primary-button outfit-generate-button" onClick={handleGenerate} disabled={generating || busyLocal}>
                {generating ? "Generating…" : outfit.modeledImage ? "Regenerate modeled photo" : "Generate modeled photo"}
              </button>
              <p className="outfit-hint">Uses your model reference photo and these pieces with your configured image provider (IMAGE_PROVIDER in .env). For OpenAI, OPENAI_IMAGE_QUALITY=medium lowers cost.</p>
            </div>

            <div className="viewer-actions">
              <button className="delete-button" type="button" onClick={handleDelete} disabled={busyLocal}>
                <Trash size={15} weight="regular" aria-hidden="true" /> {confirmDelete ? "Confirm delete (keeps clothes)" : "Delete outfit"}
              </button>
              <span className="action-spacer" />
              {dirty && <button type="button" className="secondary-button" onClick={saveDetails} disabled={busyLocal}>Save</button>}
              <button type="button" className="secondary-button" onClick={onClose}>Close</button>
            </div>
          </div>
        </aside>
      </div>
    </div>
    {modeledZoom && outfit.modeledImage && <ImageLightbox src={outfit.modeledImage} alt={`Modeled look for ${outfit.name}`} onClose={() => setModeledZoom(false)} />}
    </>
  );
}
