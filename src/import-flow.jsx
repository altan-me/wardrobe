import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowCounterClockwise, Check, MagnifyingGlassPlus, Plus, SpinnerGap, Trash, UploadSimple, WarningCircle, X } from "@phosphor-icons/react";
import { ModelReferencePicker } from "./ModelReferencePicker.jsx";
import "./import-flow.css";

const API = "/api/import/jobs";
const CONFIG_API = "/api/import/config";
const PARTS = [
  ["upperbody", "Tops"],
  ["wholebody_up", "Jackets"],
  ["lowerbody", "Bottoms"],
  ["accessories_up", "Accessories"],
  ["shoes", "Shoes"],
];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const fileToDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error || new Error("Could not read that image."));
  reader.readAsDataURL(file);
});

async function api(path, options) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options?.headers || {}) },
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(value.error || "The import job could not be updated.");
  return value;
}

function deriveStatus(job) {
  const crop = job.stages?.crop;
  const garment = job.stages?.garment;
  const modeled = job.stages?.modeled;
  if (job.error || crop?.status === "failed" || garment?.status === "failed" || modeled?.status === "failed") return { tone: "error", text: "Import needs attention", detail: crop?.error || garment?.error || modeled?.error || job.error };
  if (modeled?.status === "review") return { tone: "ready", text: "Modeled image ready for review" };
  if (modeled?.status === "processing") return { tone: "processing", text: "Styling modeled image" };
  if (garment?.status === "review") return { tone: "ready", text: "Ready for review" };
  if (garment?.status === "approved") return { tone: "processing", text: "Creating modeled image" };
  if (crop?.status === "review") return { tone: "ready", text: "Crop ready for review" };
  if (crop?.status === "approved") return { tone: "processing", text: "Creating garment image" };
  if (crop?.status === "rejected" || garment?.status === "rejected" || modeled?.status === "rejected") return { tone: "complete", text: "Import declined" };
  return { tone: "processing", text: "Extracting clothing from image" };
}

function reviewStageFor(job) {
  if (job.stages?.modeled?.status === "review") return "modeled";
  if (job.stages?.garment?.status === "review") return "garment";
  if (job.stages?.crop?.status === "review") return "crop";
  return null;
}

function hasCleanupFailure(job) {
  return job.stages?.garment?.status === "failed" && Boolean(job.stages?.garment?.failedAssetUrl);
}

function defaultDraft(job) {
  const metadata = job.metadata || {};
  return {
    name: metadata.name || "New piece",
    part: metadata.part || "upperbody",
    color: metadata.color || "#d8d0c2",
    secondaryColor: metadata.secondaryColor || "",
    tags: Array.isArray(metadata.tags) ? metadata.tags.join(", ") : (metadata.tags || ""),
  };
}

const MIN_CROP = 20; // per mille (2% of image edge)

function clampInt(value, min, max) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function defaultCropBox(job) {
  const raw = job.metadata?.boundingBox || {};
  const x = clampInt(Number(raw.x) || 0, 0, 999);
  const y = clampInt(Number(raw.y) || 0, 0, 999);
  const width = Math.max(1, Math.min(1000 - x, clampInt(Number(raw.width) || 1000 - x, 1, 1000)));
  const height = Math.max(1, Math.min(1000 - y, clampInt(Number(raw.height) || 1000 - y, 1, 1000)));
  return { x, y, width, height };
}

function CropReviewEditor({ job, box, onChange, busy, onAction }) {
  const stageRef = useRef(null);
  const dragRef = useRef(null);
  const initialBoxRef = useRef(box);
  const [naturalRatio, setNaturalRatio] = useState(1);
  const currentBoxRef = useRef(box);
  currentBoxRef.current = box;

  const startDrag = (event, mode) => {
    if (busy) return;
    event.preventDefault();
    event.stopPropagation();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    dragRef.current = { mode, startX: event.clientX, startY: event.clientY, startBox: currentBoxRef.current };
  };

  const moveDrag = (event) => {
    const drag = dragRef.current;
    if (!drag || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = ((event.clientX - drag.startX) / rect.width) * 1000;
    const dy = ((event.clientY - drag.startY) / rect.height) * 1000;
    const { mode, startBox } = drag;
    if (mode === "move") {
      onChange({ ...startBox, x: clampInt(startBox.x + dx, 0, 1000 - startBox.width), y: clampInt(startBox.y + dy, 0, 1000 - startBox.height) });
      return;
    }
    let left = startBox.x, top = startBox.y, right = startBox.x + startBox.width, bottom = startBox.y + startBox.height;
    if (mode.includes("w")) left = clampInt(startBox.x + dx, 0, right - MIN_CROP);
    if (mode.includes("e")) right = clampInt(startBox.x + startBox.width + dx, left + MIN_CROP, 1000);
    if (mode.includes("n")) top = clampInt(startBox.y + dy, 0, bottom - MIN_CROP);
    if (mode.includes("s")) bottom = clampInt(startBox.y + startBox.height + dy, top + MIN_CROP, 1000);
    onChange({ x: left, y: top, width: right - left, height: bottom - top });
  };

  const endDrag = () => { dragRef.current = null; };

  const updateField = (field, value) => {
    const num = Number(value);
    if (value === "" || !Number.isFinite(num)) return;
    const v = num * 10;
    if (field === "x") onChange({ ...box, x: clampInt(v, 0, 1000 - box.width) });
    if (field === "y") onChange({ ...box, y: clampInt(v, 0, 1000 - box.height) });
    if (field === "width") onChange({ ...box, width: clampInt(v, MIN_CROP, 1000 - box.x) });
    if (field === "height") onChange({ ...box, height: clampInt(v, MIN_CROP, 1000 - box.y) });
  };

  return (
    <div className="import-cleanup-editor">
      <p className="import-editor__stage">Adjust crop</p>
      <p className="import-card__detail">Drag the box (or its corner handles) on the original photo to frame only the complete garment. Use crop saves this exact area and starts garment generation.</p>
      <div className="crop-editor-grid">
        <figure className="crop-figure">
          <div ref={stageRef} className="crop-stage">
            <img src={job.originalAssetUrl} alt="Original uploaded photo with adjustable crop box" draggable="false" onLoad={(event) => setNaturalRatio(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight || 1)} />
            <div
              className="crop-selection"
              style={{ left: `${box.x / 10}%`, top: `${box.y / 10}%`, width: `${box.width / 10}%`, height: `${box.height / 10}%` }}
              onPointerDown={(event) => startDrag(event, "move")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              {["nw", "ne", "sw", "se"].map((corner) => (
                <span
                  key={corner}
                  className={`crop-handle crop-handle--${corner}`}
                  onPointerDown={(event) => startDrag(event, corner)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
              ))}
            </div>
          </div>
          <figcaption className="crop-caption">Original photo — drag inside box to move</figcaption>
        </figure>
        <figure className="crop-figure">
          <div className="crop-preview-box" style={{ aspectRatio: `${(box.width * naturalRatio) / box.height}` }}>
            <img src={job.originalAssetUrl} alt="Live preview of the selected crop" draggable="false" style={{ width: `${(1000 / box.width) * 100}%`, transform: `translate(${-box.x / 10}%, ${-box.y / 10}%)` }} />
          </div>
          <figcaption className="crop-caption">Live crop preview — exact area sent to garment generation</figcaption>
        </figure>
      </div>
      <div className="crop-coords">
        {[["x", "Left %"], ["y", "Top %"], ["width", "Width %"], ["height", "Height %"]].map(([field, label]) => (
          <label key={field}>{label}<input type="number" min={field === "width" || field === "height" ? 2 : 0} max={100} step="1" value={Math.round(box[field] / 10)} disabled={busy} onChange={(event) => updateField(field, event.target.value)} /></label>
        ))}
      </div>
      <div className="import-actions">
        <button className="import-button" disabled={busy} onClick={() => onAction("reject")}><Trash size={14} /> Reject</button>
        <button className="import-button" disabled={busy} onClick={() => onChange(initialBoxRef.current)}><ArrowCounterClockwise size={14} /> Reset to auto</button>
        <button className="import-button import-button--primary" disabled={busy} onClick={() => onAction("approve")}><Check size={14} weight="bold" /> Use crop</button>
      </div>
    </div>
  );
}

export function ImageLightbox({ src, alt, onClose }) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.body.classList.add("viewer-open");
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.body.classList.remove("viewer-open");
    };
  }, []);

  return (
    <div className="image-lightbox" role="dialog" aria-modal="true" aria-label={`Enlarged image: ${alt}`} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onClick={(event) => event.stopPropagation()}>
      <button type="button" className="image-lightbox__close" onClick={onClose} aria-label="Close enlarged image" autoFocus><X size={24} weight="light" aria-hidden="true" /></button>
      <img className="image-lightbox__img" src={src} alt={alt} />
    </div>
  );
}

function ReviewEditor({ job, stage, draft, setDraft, regenPrompt, setRegenPrompt, busy, onAction, onZoom }) {
  const asset = job.stages[stage]?.assetUrl;
  const isGarment = stage === "garment";
  const primaryValid = HEX_COLOR.test(draft.color);
  const secondaryValid = !draft.secondaryColor || HEX_COLOR.test(draft.secondaryColor);
  return (
    <div className="import-editor">
      <button type="button" className="preview-zoom-button" onClick={() => onZoom(asset, isGarment ? "Extracted garment" : "Generated modeled look")} aria-label={isGarment ? "Enlarge garment image" : "Enlarge modeled image"} title="Click to enlarge">
        <img className="import-editor__preview" src={asset} alt={isGarment ? "Extracted garment" : "Generated modeled look"} />
        <span className="preview-zoom-hint"><MagnifyingGlassPlus size={13} aria-hidden="true" /> Click to enlarge</span>
      </button>
      <div className="import-fields">
        <p className="import-editor__stage">{isGarment ? "Garment image" : "Modeled image"}</p>
        {isGarment ? (
          <>
            <div className="import-field"><label htmlFor={`name-${job.id}`}>Name</label><input id={`name-${job.id}`} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></div>
            <div className="import-field"><label htmlFor={`part-${job.id}`}>Category</label><select id={`part-${job.id}`} value={draft.part} onChange={(event) => setDraft({ ...draft, part: event.target.value })}>{PARTS.map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></div>
            <div className="import-field"><label htmlFor={`primary-${job.id}`}>Primary color</label><div className="import-color-row"><input id={`primary-${job.id}`} type="color" value={primaryValid ? draft.color : "#000000"} onChange={(event) => setDraft({ ...draft, color: event.target.value })} /><input aria-label="Primary color hex" aria-invalid={!primaryValid} value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.target.value })} /></div>{!primaryValid && <small className="import-field-error">Use a six-digit hex color, such as #d8d0c2.</small>}</div>
            <div className="import-field"><label htmlFor={`secondary-${job.id}`}>Secondary color <span>optional</span></label><input id={`secondary-${job.id}`} type="text" aria-invalid={!secondaryValid} placeholder="#hex or leave blank" value={draft.secondaryColor} onChange={(event) => setDraft({ ...draft, secondaryColor: event.target.value })} />{!secondaryValid && <small className="import-field-error">Use a six-digit hex color or leave this empty.</small>}</div>
            <div className="import-field"><label htmlFor={`tags-${job.id}`}>Details</label><input id={`tags-${job.id}`} value={draft.tags} placeholder="casual, cotton, striped" onChange={(event) => setDraft({ ...draft, tags: event.target.value })} /></div>
          </>
        ) : <p className="import-card__detail">Approve this editorial image to attach it to the new wardrobe piece, or regenerate it with a more specific direction.</p>}
        <div className="import-field import-regenerate-field">
          <label htmlFor={`regenerate-${job.id}-${stage}`}>Regeneration direction <span>optional</span></label>
          <textarea id={`regenerate-${job.id}-${stage}`} rows="3" value={regenPrompt} onChange={(event) => setRegenPrompt(event.target.value)} placeholder={isGarment ? "Example: preserve the original zipper and remove the retail tag" : "Example: use a quiet evening street and show the full garment"} />
        </div>
        <div className="import-actions">
          <button className="import-button" disabled={busy} onClick={() => onAction("reject")}><Trash size={14} /> Reject</button>
          <button className="import-button" disabled={busy} onClick={() => onAction("regenerate", regenPrompt)}><ArrowCounterClockwise size={14} /> Regenerate</button>
          <button className="import-button import-button--primary" disabled={busy || (isGarment && (!draft.name.trim() || !primaryValid || !secondaryValid))} onClick={() => onAction("approve")}><Check size={14} weight="bold" /> Approve</button>
        </div>
      </div>
    </div>
  );
}

function CleanupEditor({ job, tolerance, setTolerance, busy, onPreview, onAccept }) {
  const stage = job.stages.garment;
  const contaminated = stage.cleanupDiagnostics?.contaminatedPixels;
  const previewTimer = useRef(null);
  useEffect(() => () => clearTimeout(previewTimer.current), []);
  const updateTolerance = (next) => {
    setTolerance(next);
    clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => onPreview(next), 300);
  };
  return (
    <div className="import-cleanup-editor">
      <p className="import-editor__stage">Background cleanup</p>
      <p className="import-card__detail">The generated garment is preserved below. Adjust the cleanup locally—this does not call the image model again.</p>
      <div className="import-cleanup-comparison">
        <figure><img src={stage.failedAssetUrl} alt="Generated garment on its chroma background" /><figcaption>Generated source</figcaption></figure>
        <figure><img src={stage.cleanupPreviewUrl || stage.failedAssetUrl} alt="Transparent garment cleanup preview" /><figcaption>{stage.cleanupPreviewUrl ? "Cleanup preview" : "Preview appears here"}</figcaption></figure>
      </div>
      <div className="import-field import-cleanup-strength">
        <label htmlFor={`cleanup-${job.id}`}>Cleanup strength <strong>{tolerance}</strong></label>
        <input id={`cleanup-${job.id}`} type="range" min="18" max="110" step="2" value={tolerance} onChange={(event) => updateTolerance(Number(event.target.value))} />
        <div className="import-cleanup-scale"><span>Preserve more edge detail</span><span>Remove more background</span></div>
      </div>
      {Number.isFinite(contaminated) && <p className="import-card__detail">The automated check sees {contaminated.toLocaleString()} tinted edge {contaminated === 1 ? "pixel" : "pixels"}. If the preview looks clean, you can still use it.</p>}
      <div className="import-actions">
        <button className="import-button" disabled={busy} onClick={() => onPreview(tolerance)}><ArrowCounterClockwise size={14} /> Preview cleanup</button>
        <button className="import-button import-button--primary" disabled={busy} onClick={onAccept}><Check size={14} weight="bold" /> Use this cleanup</button>
      </div>
    </div>
  );
}

export function WardrobeImportFlow({ onGarmentApproved, onModeledApproved, referenceVersion = 0 }) {
  const inputRef = useRef(null);
  const [jobs, setJobs] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [cropBoxes, setCropBoxes] = useState({});
  const [regenerationPrompts, setRegenerationPrompts] = useState({});
  const [cleanupTolerances, setCleanupTolerances] = useState({});
  const [dragging, setDragging] = useState(false);
  const [open, setOpen] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [selectedReviewId, setSelectedReviewId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [uploading, setUploading] = useState([]);
  const [setup, setSetup] = useState(null);

  useEffect(() => {
    api(CONFIG_API).then(setSetup).catch((requestError) => setSetup({ ready: false, error: requestError.message }));
    api(API)
      .then((storedJobs) => {
        const visibleJobs = storedJobs.filter((job) => job.status !== "complete" && job.stages?.crop?.status !== "rejected" && job.stages?.garment?.status !== "rejected" && job.stages?.modeled?.status !== "rejected");
        setJobs(visibleJobs);
        setDrafts(Object.fromEntries(visibleJobs.map((job) => [job.id, defaultDraft(job)])));
      })
      .catch(() => {});
  }, []);

  // Refresh setup readiness when the reference photo is uploaded/replaced from the header menu.
  useEffect(() => {
    if (!referenceVersion) return;
    api(CONFIG_API).then(setSetup).catch(() => {});
  }, [referenceVersion]);

  const reloadSetup = useCallback(() => {
    return api(CONFIG_API).then(setSetup).catch((requestError) => setSetup({ ready: false, error: requestError.message }));
  }, []);

  const refresh = useCallback(async (id) => {
    try {
      const next = await api(`${API}/${id}`);
      setJobs((current) => current.map((job) => job.id === id ? next : job));
      setDrafts((current) => current[id] ? current : { ...current, [id]: defaultDraft(next) });
    } catch (requestError) { setError(requestError.message); }
  }, []);

  useEffect(() => {
    if (!jobs.some((job) => (job.stages?.crop?.status === "approved" && ["processing", "pending", "queued"].includes(job.stages?.garment?.status)) || ["processing", "queued"].includes(job.stages?.modeled?.status) || (job.stages?.garment?.status === "approved" && job.stages?.modeled?.status === "pending"))) return undefined;
    const timer = setInterval(() => jobs.forEach((job) => refresh(job.id)), 900);
    return () => clearInterval(timer);
  }, [jobs, refresh]);

  const submitFiles = useCallback(async (files) => {
    if (!setup?.ready) { setOpen(true); return; }
    // Some phone pickers leave file.type empty; accept by extension too and never drop silently.
    const images = [...(files || [])].filter((file) => file.type.startsWith("image/") || /\.(png|jpe?g|webp|avif|heic|heif)$/i.test(file.name || ""));
    if (!images.length) {
      if (files?.length) { setOpen(true); setError("Please choose an image file."); }
      return;
    }
    // Open immediately with progress feedback — analysis can take 20-60s per photo.
    setOpen(true);
    setDragging(false); setError(""); setNotice(null);
    for (const file of images) {
      let uploadId = "";
      try {
        // crypto.randomUUID is HTTPS/localhost-only; plain LAN HTTP needs a fallback.
        uploadId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const imageDataUrl = await fileToDataUrl(file);
        setUploading((current) => [...current, { id: uploadId, name: file.name, dataUrl: imageDataUrl }]);
        const result = await api(API, { method: "POST", body: JSON.stringify({ imageDataUrl, metadata: { name: file.name.replace(/\.[^.]+$/, "") } }) });
        const createdJobs = result.jobs || [result];
        if (!createdJobs.length && result.noClothingDetected) {
          setNotice({ tone: "complete", text: "No clothing detected", detail: `We couldn’t find a distinct wearable item in ${file.name}. Try a clearer or more tightly framed image.` });
          continue;
        }
        setJobs((current) => [...current, ...createdJobs]);
        setDrafts((current) => ({ ...current, ...Object.fromEntries(createdJobs.map((job) => [job.id, defaultDraft(job)])) }));
        setCropBoxes((current) => ({ ...current, ...Object.fromEntries(createdJobs.map((job) => [job.id, defaultCropBox(job)])) }));
      } catch (requestError) {
        setError(requestError.message);
        setOpen(true);
      } finally {
        setUploading((current) => current.filter((item) => item.id !== uploadId));
      }
    }
  }, [setup]);

  useEffect(() => {
    let depth = 0;
    const onDragEnter = (event) => { if (![...event.dataTransfer.types].includes("Files")) return; event.preventDefault(); depth += 1; setDragging(true); };
    const onDragOver = (event) => { if ([...event.dataTransfer.types].includes("Files")) event.preventDefault(); };
    const onDragLeave = (event) => { event.preventDefault(); depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const onDrop = (event) => { event.preventDefault(); depth = 0; setDragging(false); submitFiles(event.dataTransfer.files); };
    const onPaste = (event) => { const files = [...event.clipboardData.files]; if (files.some((file) => file.type.startsWith("image/") || /\.(png|jpe?g|webp|avif)$/i.test(file.name || ""))) { event.preventDefault(); submitFiles(files); } };
    window.addEventListener("dragenter", onDragEnter); window.addEventListener("dragover", onDragOver); window.addEventListener("dragleave", onDragLeave); window.addEventListener("drop", onDrop); window.addEventListener("paste", onPaste);
    return () => { window.removeEventListener("dragenter", onDragEnter); window.removeEventListener("dragover", onDragOver); window.removeEventListener("dragleave", onDragLeave); window.removeEventListener("drop", onDrop); window.removeEventListener("paste", onPaste); };
  }, [submitFiles]);

  const perform = async (job, stage, action, prompt = "") => {
    setBusyId(job.id); setError("");
    try {
      if (stage === "garment" && action === "approve") {
        const draft = drafts[job.id];
        const metadata = { ...draft, secondaryColor: draft.secondaryColor || null, tags: draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean) };
        await api(`${API}/${job.id}/metadata`, { method: "PATCH", body: JSON.stringify({ metadata }) });
        const updated = await api(`${API}/${job.id}/stages/garment/approve`, { method: "POST" });
        const garmentPath = `/api/import/library/import-${job.id}-garment.png`;
        onGarmentApproved?.({ id: `import-${job.id}`, ...metadata, image: garmentPath, thumbnail: garmentPath, modeledImage: null, palette: [metadata.color, metadata.secondaryColor].filter(Boolean), importJobId: job.id });
        setJobs((current) => current.map((item) => item.id === job.id ? updated : item));
      } else if (stage === "crop" && action === "approve") {
        const boundingBox = cropBoxes[job.id] || defaultCropBox(job);
        await api(`${API}/${job.id}/crop`, { method: "PATCH", body: JSON.stringify({ boundingBox }) });
        const updated = await api(`${API}/${job.id}/stages/crop/approve`, { method: "POST" });
        setJobs((current) => current.map((item) => item.id === job.id ? updated : item));
      } else {
        const updated = await api(`${API}/${job.id}/stages/${stage}/${action}`, { method: "POST", body: action === "regenerate" ? JSON.stringify({ prompt }) : undefined });
        const removeFromQueue = action === "reject" || (stage === "modeled" && action === "approve");
        const remainingJobs = removeFromQueue ? jobs.filter((item) => item.id !== job.id) : null;
        setJobs((current) => removeFromQueue ? current.filter((item) => item.id !== job.id) : current.map((item) => item.id === job.id ? updated : item));
        if (removeFromQueue) {
          setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== job.id)));
          setSelectedReviewId(null);
          if (!remainingJobs.length) setOpen(false);
        }
        if (action === "regenerate") setRegenerationPrompts((current) => ({ ...current, [`${job.id}:${stage}`]: "" }));
        if (stage === "modeled" && action === "approve") onModeledApproved?.(job.id, `/api/import/library/import-${job.id}-modeled.png`);
      }
    } catch (requestError) { setError(requestError.message); }
    finally { setBusyId(null); }
  };

  const performCleanup = async (job, action, requestedTolerance) => {
    setBusyId(job.id); setError("");
    try {
      const tolerance = requestedTolerance ?? cleanupTolerances[job.id] ?? job.stages?.garment?.cleanupTolerance ?? 46;
      const updated = await api(`${API}/${job.id}/stages/garment/cleanup-${action}`, { method: "POST", body: JSON.stringify({ tolerance }) });
      setJobs((current) => current.map((item) => item.id === job.id ? updated : item));
      setCleanupTolerances((current) => ({ ...current, [job.id]: updated.stages?.garment?.cleanupTolerance ?? tolerance }));
      setSelectedReviewId(job.id);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusyId(null); }
  };

  const deleteJob = async (job) => {
    setBusyId(job.id); setError("");
    try {
      await api(`${API}/${job.id}`, { method: "DELETE" });
      const remaining = jobs.filter((item) => item.id !== job.id);
      setJobs(remaining);
      setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== job.id)));
      if (selectedReviewId === job.id) setSelectedReviewId(null);
      if (!remaining.length) setOpen(false);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusyId(null); }
  };

  const active = jobs[jobs.length - 1];
  const setupRequired = setup?.ready === false;
  const activeStatus = setupRequired ? { tone: "error", text: "Setup required" } : uploading.length ? { tone: "processing", text: uploading.length > 1 ? `Analyzing ${uploading.length} photos…` : "Analyzing photo…" } : active ? deriveStatus(active) : error ? { tone: "error", text: "Import failed — click to view" } : notice;
  const readyCount = jobs.filter((job) => deriveStatus(job).tone === "ready").length;
  const selectedReviewJob = jobs.find((job) => job.id === selectedReviewId && (reviewStageFor(job) || hasCleanupFailure(job)));
  const reviewJob = selectedReviewJob || jobs.find((job) => reviewStageFor(job)) || jobs.find((job) => hasCleanupFailure(job)) || active;
  const reviewStage = reviewJob ? reviewStageFor(reviewJob) : null;
  const progress = 0;
  const hasImportActivity = Boolean(jobs.length || notice || setupRequired || uploading.length || error);

  return (
    <>
      <input ref={inputRef} type="file" accept="image/*" multiple hidden disabled={!setup?.ready} onChange={(event) => { submitFiles(event.target.files); event.target.value = ""; }} />
      <div className="import-drop-overlay" data-active={dragging && !setupRequired} aria-hidden={!dragging || setupRequired}><div className="import-drop-target is-over"><UploadSimple size={34} weight="light" /><h2>Drop clothing images</h2><p>A single garment or a photo of a full outfit works. Your wardrobe stays exactly where you left it.</p></div></div>
      <aside className={`import-tray${hasImportActivity ? " is-expanded" : ""}`} aria-label="Wardrobe imports">
        <button className="import-tray__button" type="button" onClick={() => setupRequired || hasImportActivity ? setOpen(true) : inputRef.current?.click()} aria-label={setupRequired ? "Open setup instructions" : hasImportActivity ? "Open import progress" : "Add clothes"}>{activeStatus?.tone === "processing" ? <SpinnerGap size={19} className="import-spinner" /> : activeStatus?.tone === "error" ? <WarningCircle size={19} /> : readyCount ? <span>{readyCount}</span> : notice ? <X size={18} /> : <Plus size={19} />}</button>
        <div className="import-tray__actions">{active && <img className="import-tray__preview" src={active.stages?.garment?.assetUrl || active.stages?.garment?.failedAssetUrl || active.stages?.crop?.assetUrl || active.originalAssetUrl} alt="" />}<span className="import-tray__label">{activeStatus?.text || "Add clothes"}</span>{!setupRequired && <button className="import-icon-button" type="button" onClick={() => inputRef.current?.click()} aria-label="Choose images"><UploadSimple size={17} /></button>}</div>
      </aside>
      <div className="import-popover-backdrop" data-open={open} onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
        <section className="import-popover" role="dialog" aria-modal="true" aria-labelledby="import-title">
          <header className="import-popover__header"><div><p className="import-popover__eyebrow">Wardrobe import</p><h2 className="import-popover__title" id="import-title">{setupRequired ? (!setup.error && !setup.providerError && !setup.hasModelReference && setup.hasMistralApiKey && setup.hasImageApiKey ? "Add model reference photo" : "Setup required") : uploading.length ? activeStatus.text : readyCount ? `${readyCount} ready for review` : activeStatus?.tone === "error" ? "Import needs attention" : jobs.length ? "Preparing new pieces" : notice?.text || "Add to your wardrobe"}</h2></div><button className="import-icon-button" type="button" onClick={() => setOpen(false)} aria-label="Close import progress"><X size={20} /></button></header>
          {error && <p className="import-status is-error" role="alert">{error}</p>}
          {setupRequired ? (
            <div className="import-setup-panel">
              {setup.error ? (
                <div className="import-drop-target import-setup-warning">
                  <WarningCircle size={30} />
                  <h2>Could not load setup status</h2>
                  <p>{setup.error}. Check that the server is running and reachable, then retry.</p>
                  <button type="button" className="import-button" onClick={reloadSetup}>Retry</button>
                </div>
              ) : (
                <>
                  {setup.providerError && <p className="import-status is-error" role="alert">{setup.providerError}</p>}
                  {!setup.providerError && (!setup.hasMistralApiKey || !setup.hasImageApiKey) && (
                    <div className="import-drop-target import-setup-warning">
                      <WarningCircle size={30} />
                      <h2>API keys required</h2>
                      <p>Add {[!setup.hasMistralApiKey && "MISTRAL_API_KEY", !setup.hasImageApiKey && (setup.imageApiKeyEnv || "OPENAI_API_KEY")].filter(Boolean).map((name) => <code key={name}>{name} </code>)} to <code>.env</code>, then restart the server.</p>
                    </div>
                  )}
                  {!setup.hasModelReference && <ModelReferencePicker variant="card" setup={setup} version={referenceVersion} onUpdate={setSetup} onPreview={(src, alt) => setLightbox({ src, alt })} />}
                </>
              )}
            </div>
          ) : !jobs.length ? uploading.length ? (
            <div className="import-analyzing" role="status" aria-live="polite">
              <div className="import-analyzing__previews">{uploading.slice(0, 4).map((item) => <img key={item.id} src={item.dataUrl} alt={item.name} />)}</div>
              <SpinnerGap size={28} className="import-spinner" aria-hidden="true" />
              <h2>{uploading.length > 1 ? `Analyzing ${uploading.length} photos…` : "Analyzing your photo…"}</h2>
              <p>Detecting garments and framing crop boxes with Mistral. This can take 20–60 seconds per photo — close this panel if you like and the tray will keep showing progress.</p>
            </div>
          ) : <div className="import-drop-target"><UploadSimple size={28} /><h2>{notice ? "Try another image" : error ? "Upload failed — try another image" : "Choose or paste an image"}</h2><p>{notice?.detail || (error ? "The upload did not finish. Check the error above and try again." : "We’ll isolate each clothing item, suggest its details, and hold everything for your approval.")}</p><button className="import-button import-button--primary" disabled={!setup?.ready} onClick={() => { setNotice(null); inputRef.current?.click(); }}>Choose images</button></div> : (
            <>
              {uploading.length > 0 && <div className="import-upload-banner" role="status"><SpinnerGap size={15} className="import-spinner" aria-hidden="true" /> Analyzing {uploading.length === 1 ? "another photo" : `${uploading.length} more photos`} with Mistral…</div>}
              <div className={`import-progress${activeStatus?.tone !== "processing" ? " is-reviewing" : progress < 100 ? " is-indeterminate" : ""}`}><div className="import-progress__meta"><span>{activeStatus?.text}</span><span>{jobs.length} {jobs.length === 1 ? "item" : "items"}</span></div>{activeStatus?.tone === "processing" && <div className="import-progress__track"><div className="import-progress__bar" style={{ "--import-progress": `${progress}%` }} /></div>}</div>
              {reviewJob && reviewStage === "crop" ? <CropReviewEditor key={reviewJob.id} job={reviewJob} box={cropBoxes[reviewJob.id] || defaultCropBox(reviewJob)} onChange={(box) => setCropBoxes((current) => ({ ...current, [reviewJob.id]: box }))} busy={busyId === reviewJob.id} onAction={(action) => perform(reviewJob, "crop", action)} /> : reviewJob && reviewStage ? <ReviewEditor job={reviewJob} stage={reviewStage} draft={drafts[reviewJob.id] || defaultDraft(reviewJob)} setDraft={(draft) => setDrafts((current) => ({ ...current, [reviewJob.id]: draft }))} regenPrompt={regenerationPrompts[`${reviewJob.id}:${reviewStage}`] || ""} setRegenPrompt={(prompt) => setRegenerationPrompts((current) => ({ ...current, [`${reviewJob.id}:${reviewStage}`]: prompt }))} busy={busyId === reviewJob.id} onAction={(action, prompt) => perform(reviewJob, reviewStage, action, prompt)} onZoom={(src, alt) => setLightbox({ src, alt })} /> : reviewJob && hasCleanupFailure(reviewJob) ? <CleanupEditor job={reviewJob} tolerance={cleanupTolerances[reviewJob.id] ?? reviewJob.stages.garment.cleanupTolerance ?? 46} setTolerance={(tolerance) => setCleanupTolerances((current) => ({ ...current, [reviewJob.id]: tolerance }))} busy={busyId === reviewJob.id} onPreview={(tolerance) => performCleanup(reviewJob, "preview", tolerance)} onAccept={() => performCleanup(reviewJob, "accept")} /> : null}
              <div className="import-card-list">{jobs.map((job) => { const status = deriveStatus(job); const itemName = drafts[job.id]?.name || job.metadata?.name || "New piece"; const failedStage = job.stages?.garment?.status === "failed" ? "garment" : job.stages?.modeled?.status === "failed" ? "modeled" : null; return <article className={`import-card is-${status.tone}${reviewJob?.id === job.id ? " is-selected" : ""}`} key={job.id}><img className="import-card__image" src={job.stages?.garment?.assetUrl || job.stages?.garment?.failedAssetUrl || job.stages?.crop?.assetUrl || job.originalAssetUrl} alt="" /><div className="import-card__body"><h3 className="import-card__title">{itemName}</h3><p className="import-card__detail import-card__detail--status" data-tone={status.tone}>{status.tone === "error" ? status.detail : status.text}</p></div><div className="import-card__actions">{status.tone === "ready" && <button className="import-icon-button" onClick={() => { setSelectedReviewId(job.id); setOpen(true); }} aria-label={`Review ${itemName}`}><Check size={17} /></button>}{failedStage && <button className="import-button import-card__retry" disabled={busyId === job.id} onClick={() => perform(job, failedStage, "regenerate", "")}><ArrowCounterClockwise size={14} /> Retry</button>}<button className="import-icon-button import-card__delete" disabled={busyId === job.id} onClick={() => deleteJob(job)} aria-label={`Delete ${itemName} from import queue`}><Trash size={16} /></button></div></article>; })}</div>
              <div className="import-actions"><button className="import-button" onClick={() => inputRef.current?.click()}><Plus size={14} /> Add another</button></div>
            </>
          )}
          {setup?.hasModelReference && !setupRequired && <ModelReferencePicker variant="compact" setup={setup} version={referenceVersion} onUpdate={setSetup} onPreview={(src, alt) => setLightbox({ src, alt })} />}
        </section>
      </div>
      {lightbox && <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />}
    </>
  );
}
