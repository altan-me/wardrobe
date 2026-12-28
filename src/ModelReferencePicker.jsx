import { useRef, useState } from "react";
import { UploadSimple } from "@phosphor-icons/react";
import "./model-reference.css";

async function uploadReference(imageDataUrl) {
  const res = await fetch("/api/import/model-reference", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageDataUrl }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not save the reference photo.");
  return data;
}

export function ModelReferencePicker({ setup, onUpdate, variant = "compact", version = 0, onPreview }) {
  const inputRef = useRef(null);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  const imgSrc = `/api/import/model-reference?v=${version}-${tick}`;

  const pickFile = (file) => {
    if (!file) return;
    if (!file.type.startsWith("image/") && !/\.(png|jpe?g|webp|avif|heic|heif)$/i.test(file.name || "")) { setError("Please choose an image file."); return; }
    setError("");
    const reader = new FileReader();
    reader.onload = () => setPending({ dataUrl: reader.result, name: file.name });
    reader.onerror = () => setError("Could not read that image.");
    reader.readAsDataURL(file);
  };

  const savePending = async () => {
    if (!pending) return;
    setBusy(true); setError("");
    try {
      const updated = await uploadReference(pending.dataUrl);
      setPending(null);
      setTick((t) => t + 1);
      onUpdate(updated);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/import/model-reference", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not remove the reference photo.");
      setPending(null);
      setTick((t) => t + 1);
      onUpdate(data);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  const hiddenInput = (
    <input ref={inputRef} type="file" accept="image/*" hidden onChange={(event) => { pickFile(event.target.files?.[0]); event.target.value = ""; }} />
  );

  if (variant === "card" && !setup.hasModelReference) {
    return (
      <div className="mrp-card">
        <h3>Add your model reference photo</h3>
        <p>A clear photo of yourself used only for modeled outfit photos. Saved to <code>{setup.modelReference || "data/model-reference.png"}</code> on the server — persists in your data volume, no restart needed.</p>
        {pending && <img className="mrp-card-preview" src={pending.dataUrl} alt="Selected model reference" />}
        {error && <p className="mrp-error" role="alert">{error}</p>}
        <div className="mrp-actions center">
          {pending ? (
            <>
              <button type="button" className="import-button" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
              <button type="button" className="import-button" disabled={busy} onClick={() => inputRef.current?.click()}>Choose different</button>
              <button type="button" className="import-button import-button--primary" disabled={busy} onClick={savePending}>{busy ? "Saving…" : "Save reference photo"}</button>
            </>
          ) : (
            <button type="button" className="import-button import-button--primary" disabled={busy} onClick={() => inputRef.current?.click()}><UploadSimple size={15} /> Choose reference photo</button>
          )}
        </div>
        {hiddenInput}
      </div>
    );
  }

  // Compact layout shared by the import popover bottom bar and the header menu.
  return (
    <div className={`mrp-compact${variant === "menu" ? " in-menu" : ""}`}>
      {pending ? (
        <>
          <div className="mrp-thumb-box dashed"><img src={pending.dataUrl} alt="New model reference preview" /></div>
          <span className="mrp-label">New photo — not saved yet</span>
          <div className="mrp-actions">
            <button type="button" className="mrp-btn" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
            <button type="button" className="mrp-btn primary" disabled={busy} onClick={savePending}>{busy ? "Saving…" : "Save photo"}</button>
          </div>
        </>
      ) : setup.hasModelReference ? (
        <>
          {onPreview ? (
            <button type="button" className="mrp-thumb-btn" onClick={() => onPreview(imgSrc, "Model reference photo")} aria-label="Enlarge current model reference" title="Click to enlarge">
              <img src={imgSrc} alt="Current model reference" />
            </button>
          ) : (
            <div className="mrp-thumb-box"><img src={imgSrc} alt="Current model reference" /></div>
          )}
          <span className="mrp-label">Model reference photo</span>
          <div className="mrp-actions">
            <button type="button" className="mrp-btn" disabled={busy} onClick={() => inputRef.current?.click()}>Replace</button>
            <button type="button" className="mrp-btn" disabled={busy} onClick={remove}>Remove</button>
          </div>
        </>
      ) : (
        <>
          <span className="mrp-label">No reference photo saved yet.</span>
          <button type="button" className="mrp-btn primary full" disabled={busy} onClick={() => inputRef.current?.click()}>
            <UploadSimple size={14} aria-hidden="true" /> {busy ? "Working…" : "Upload reference photo…"}
          </button>
        </>
      )}
      {error && <p className="mrp-error" role="alert">{error}</p>}
      {hiddenInput}
    </div>
  );
}
