import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaretRight, Check, List, MagnifyingGlassPlus, Plus, SignOut, Trash, X } from "@phosphor-icons/react";
import { ImageLightbox, WardrobeImportFlow } from "./import-flow.jsx";
import { ModelReferencePicker } from "./ModelReferencePicker.jsx";
import { OutfitGalleryItem, OutfitSelectionBar, OutfitViewer } from "./outfits.jsx";
import { applyTheme, readInitialTheme, THEMES } from "./theme.js";
import { COLOR_SWATCHES, matchesColorFamily } from "./colors.js";

const formatUsd = (value) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(value || 0);

function UsageSummary({ usage }) {
  if (!usage) return <p className="header-menu-hint">Loading…</p>;
  if (!usage.allTimeCount) return <p className="header-menu-hint">No image generations tracked yet.</p>;
  const images = (count) => `${count} image${count === 1 ? "" : "s"}`;
  return (
    <>
      <p className="usage-line"><strong>{formatUsd(usage.monthCostUsd)}</strong> this month · {images(usage.monthCount)}</p>
      <p className="usage-line usage-muted">Last month {formatUsd(usage.prevMonthCostUsd)} · All time {formatUsd(usage.allTimeCostUsd)} ({images(usage.allTimeCount)})</p>
      {usage.breakdown.map((row) => (
        <p className="usage-line" key={`${row.provider}|${row.model}|${row.quality}|${row.imageSize}`}>
          {row.provider === "gemini" ? "Gemini" : "OpenAI"} {row.model}{row.quality ? ` · ${row.quality}` : row.imageSize ? ` · ${row.imageSize}` : ""} — {formatUsd(row.costUsd)} ({images(row.count)})
        </p>
      ))}
      {usage.budgetUsd > 0 && (
        <>
          <div className="usage-budget" role="img" aria-label={`${formatUsd(usage.monthCostUsd)} of ${formatUsd(usage.budgetUsd)} monthly budget`}>
            <span style={{ width: `${Math.min(100, (usage.monthCostUsd / usage.budgetUsd) * 100)}%` }} />
          </div>
          <p className="usage-line usage-muted">{formatUsd(usage.monthCostUsd)} of {formatUsd(usage.budgetUsd)} monthly budget</p>
        </>
      )}
      <p className="usage-note">Estimated locally from token counts at list prices.</p>
    </>
  );
}

function HeaderMenu({ theme, onThemeChange, onReferenceChange }) {
  const [open, setOpen] = useState(false);
  const [usage, setUsage] = useState(null);
  const [refSetup, setRefSetup] = useState(null);
  const [signingOut, setSigningOut] = useState(false);
  const [tick, setTick] = useState(0);
  const [lightboxSrc, setLightboxSrc] = useState(null);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/import/usage", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (!cancelled && data) setUsage(data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    setLightboxSrc(null);
    fetch("/api/import/config", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((config) => { if (config) { setRefSetup(config); setTick(Date.now()); } })
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => { if (!wrapRef.current?.contains(event.target)) setOpen(false); };
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !lightboxSrc) {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, lightboxSrc]);

  return (
    <div className="header-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`header-menu-button${open ? " open" : ""}`}
        onClick={() => setOpen((current) => !current)}
        aria-label={open ? "Close menu" : "Open menu"}
        aria-expanded={open}
        aria-controls="header-appearance-menu"
      >
        {open ? <X size={20} weight="regular" aria-hidden="true" /> : <List size={20} weight="regular" aria-hidden="true" />}
      </button>
      {open && (
        <div className="header-menu-popover" id="header-appearance-menu" role="group" aria-label="Theme and model reference">
          <p className="header-menu-label">Theme</p>
          {Object.entries(THEMES).map(([id, option]) => (
            <button
              key={id}
              type="button"
              className={`header-menu-option${theme === id ? " active" : ""}`}
              aria-pressed={theme === id}
              onClick={() => { onThemeChange(id); setOpen(false); buttonRef.current?.focus(); }}
            >
              <span className="theme-swatch" style={{ background: option.swatch }} aria-hidden="true" />
              <span className="header-menu-option-label">{option.label === "Pink" ? "Soft pink" : option.label}</span>
              {theme === id && <Check size={14} weight="bold" aria-hidden="true" />}
            </button>
          ))}

          <div className="header-menu-divider" />
          <p className="header-menu-label">Model reference</p>
          {refSetup ? (
            <ModelReferencePicker
              variant="menu"
              setup={refSetup}
              version={tick}
              onUpdate={(nextSetup) => { setRefSetup(nextSetup); onReferenceChange?.(); }}
              onPreview={(src) => setLightboxSrc(src)}
            />
          ) : <p className="header-menu-hint">Loading…</p>}

          <div className="header-menu-divider" />
          <p className="header-menu-label">Image usage</p>
          <UsageSummary usage={usage} />

          <div className="header-menu-divider" />
          <button
            type="button"
            className="header-menu-option"
            disabled={signingOut}
            onClick={async () => {
              setSigningOut(true);
              try { await fetch("/api/auth/logout", { method: "POST" }); } catch { /* clear local state anyway */ }
              window.location.reload();
            }}
          >
            <SignOut size={14} aria-hidden="true" />
            <span className="header-menu-option-label">{signingOut ? "Signing out…" : "Sign out"}</span>
          </button>
        </div>
      )}
      {lightboxSrc && <ImageLightbox src={lightboxSrc} alt="Model reference photo" onClose={() => setLightboxSrc(null)} />}
    </div>
  );
}

const TYPES = [
  { id: "all", label: "All" },
  { id: "upperbody", label: "Tops", singular: "Top" },
  { id: "wholebody_up", label: "Jackets", singular: "Jacket" },
  { id: "lowerbody", label: "Bottoms", singular: "Bottom" },
  { id: "one_piece", label: "One-piece", singular: "One-piece" },
  { id: "accessories_up", label: "Accessories", singular: "Accessory" },
  { id: "shoes", label: "Shoes", singular: "Shoes" },
];
const OUTFIT_NAV_TYPE = { id: "outfits", label: "Outfits", singular: "Outfit" };
const NAV_TYPES = [TYPES[0], OUTFIT_NAV_TYPE, ...TYPES.slice(1)];

const TYPE_MAP = Object.fromEntries([...TYPES, OUTFIT_NAV_TYPE].map((type) => [type.id, type]));
const TYPE_ORDER = Object.fromEntries(TYPES.slice(1).map((type, index) => [type.id, index]));


function rgbToHex(red, green, blue) {
  return `#${[red, green, blue].map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0")).join("")}`;
}

function colorDistance(first, second) {
  return Math.sqrt(
    ((first.red - second.red) ** 2)
    + ((first.green - second.green) ** 2)
    + ((first.blue - second.blue) ** 2),
  );
}

function extractPalette(image) {
  const canvas = document.createElement("canvas");
  canvas.width = 72;
  canvas.height = 72;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const buckets = new Map();

  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3];
    if (alpha < 72) continue;

    const red = pixels[index];
    const green = pixels[index + 1];
    const blue = pixels[index + 2];
    const key = `${Math.round(red / 28)}-${Math.round(green / 28)}-${Math.round(blue / 28)}`;
    const current = buckets.get(key) || { red: 0, green: 0, blue: 0, count: 0 };
    current.red += red;
    current.green += green;
    current.blue += blue;
    current.count += 1;
    buckets.set(key, current);
  }

  const ranked = [...buckets.values()]
    .map((bucket) => ({
      red: Math.round(bucket.red / bucket.count),
      green: Math.round(bucket.green / bucket.count),
      blue: Math.round(bucket.blue / bucket.count),
      count: bucket.count,
    }))
    .sort((a, b) => b.count - a.count);

  const selected = [];
  for (const color of ranked) {
    if (selected.every((existing) => colorDistance(existing, color) > 38)) selected.push(color);
    if (selected.length === 5) break;
  }

  return selected.map((color) => rgbToHex(color.red, color.green, color.blue));
}

function buildSamplingCanvas(image) {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d", { willReadFrequently: true }).drawImage(image, 0, 0);
  return canvas;
}

function sampleImageColor(image, canvas, event) {
  const bounds = image.getBoundingClientRect();
  const scale = Math.min(bounds.width / image.naturalWidth, bounds.height / image.naturalHeight);
  const renderedWidth = image.naturalWidth * scale;
  const renderedHeight = image.naturalHeight * scale;
  const offsetX = (bounds.width - renderedWidth) / 2;
  const offsetY = (bounds.height - renderedHeight) / 2;
  const imageX = Math.floor((event.clientX - bounds.left - offsetX) / scale);
  const imageY = Math.floor((event.clientY - bounds.top - offsetY) / scale);

  if (imageX < 0 || imageY < 0 || imageX >= canvas.width || imageY >= canvas.height) return null;

  const context = canvas.getContext("2d", { willReadFrequently: true });
  for (let radius = 0; radius <= 18; radius += 2) {
    const startX = Math.max(0, imageX - radius);
    const startY = Math.max(0, imageY - radius);
    const width = Math.min(canvas.width - startX, (radius * 2) + 1);
    const height = Math.min(canvas.height - startY, (radius * 2) + 1);
    const data = context.getImageData(startX, startY, width, height).data;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] > 96) return rgbToHex(data[index], data[index + 1], data[index + 2]);
    }
  }

  return null;
}

function GalleryItem({ item, selected, onOpen }) {
  const type = TYPE_MAP[item.part]?.singular || "wardrobe item";

  return (
    <button
      className={`gallery-item${selected ? " selected" : ""}`}
      type="button"
      onClick={() => onOpen(item.id)}
      aria-label={`View ${item.name || type}`}
      aria-pressed={selected}
      data-testid={`wardrobe-item-${item.id}`}
    >
      <img src={item.thumbnail || item.image} alt="" loading="lazy" decoding="async" />
    </button>
  );
}

function TagEditor({ tags, onChange }) {
  const [input, setInput] = useState("");

  const addTag = () => {
    const nextTag = input.trim().replace(/^#/, "");
    if (!nextTag || tags.some((tag) => tag.toLowerCase() === nextTag.toLowerCase())) return;
    onChange([...tags, nextTag]);
    setInput("");
  };

  return (
    <div className="tag-editor">
      <div className="editable-tags">
        {tags.map((tag) => (
          <span className="editable-tag" key={tag}>
            {tag}
            <button type="button" onClick={() => onChange(tags.filter((existing) => existing !== tag))} aria-label={`Remove ${tag}`}>
              <X size={12} weight="regular" aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
      <div className="tag-input-row">
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              addTag();
            }
          }}
          placeholder="Add a detail"
          aria-label="Add detail tag"
        />
        <button type="button" onClick={addTag} disabled={!input.trim()} aria-label="Add detail">
          <Plus size={15} weight="regular" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function ColorControl({ label, field, value, palette, onChange, sampling, setSampling, optional = false, onClear, onAdd }) {
  if (optional && !value) {
    return (
      <div className="color-slot empty-color-slot">
        <div className="color-slot-heading">
          <span>{label}</span>
          <small>Optional</small>
        </div>
        <p>No distinct secondary color detected.</p>
        <button className="add-secondary-button" type="button" onClick={onAdd}>Add secondary color</button>
      </div>
    );
  }

  return (
    <div className="color-slot">
      <div className="color-slot-heading">
        <span>{label}</span>
        {optional && <button type="button" onClick={onClear}>Remove</button>}
      </div>
      <label className="selected-color-control">
        <input
          type="color"
          value={value || "#9a9286"}
          onChange={(event) => onChange(event.target.value)}
          aria-label={`Choose ${label.toLowerCase()}`}
        />
        <span className="selected-color-copy">
          <small>Selected</small>
          <strong>{value || "Custom"}</strong>
        </span>
      </label>
      <div className="suggestion-heading">
        <span>Image suggestions</span>
        <small>Click to apply</small>
      </div>
      <div className="palette" aria-label={`${label} suggestions from image`}>
        {palette.map((color) => (
          <button
            type="button"
            key={color}
            className={value?.toLowerCase() === color.toLowerCase() ? "active" : ""}
            style={{ backgroundColor: color }}
            onClick={() => onChange(color)}
            aria-label={`Use ${color} as ${label.toLowerCase()}`}
            title={color}
          />
        ))}
      </div>
      <button
        className={`sample-button${sampling === field ? " active" : ""}`}
        type="button"
        onClick={() => setSampling((current) => current === field ? null : field)}
      >
        {sampling === field ? "Cancel picking" : `Pick ${label.toLowerCase()} from image`}
      </button>
    </div>
  );
}

function ItemEditor({ draft, setDraft, palette, sampling, setSampling, sampleStatus }) {
  const suggestedSecondary = palette.find((color) => color.toLowerCase() !== draft.color?.toLowerCase()) || "#9a9286";

  return (
    <div className="item-editor">
      <label className="field">
        <span>Name</span>
        <input
          value={draft.name}
          onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
          placeholder={TYPE_MAP[draft.part]?.singular || "Wardrobe item"}
        />
      </label>

      <label className="field">
        <span>Category</span>
        <select value={draft.part} onChange={(event) => setDraft((current) => ({ ...current, part: event.target.value }))}>
          {TYPES.slice(1).map((type) => <option value={type.id} key={type.id}>{type.label}</option>)}
        </select>
      </label>

      <fieldset className="color-field">
        <legend>Colors</legend>
        <div className="colors-editor">
          <ColorControl
            label="Primary color"
            field="primary"
            value={draft.color}
            palette={palette}
            onChange={(color) => setDraft((current) => ({ ...current, color }))}
            sampling={sampling}
            setSampling={setSampling}
          />
          <ColorControl
            label="Secondary color"
            field="secondary"
            value={draft.secondaryColor}
            palette={palette}
            onChange={(secondaryColor) => setDraft((current) => ({ ...current, secondaryColor }))}
            sampling={sampling}
            setSampling={setSampling}
            optional
            onClear={() => setDraft((current) => ({ ...current, secondaryColor: null }))}
            onAdd={() => setDraft((current) => ({ ...current, secondaryColor: suggestedSecondary }))}
          />
        </div>
        <p className="color-help" aria-live="polite">{sampling ? `Click anywhere on the garment to sample the ${sampling} color.` : sampleStatus || "Primary colors come from the image. A secondary is suggested only when a distinct color has meaningful coverage."}</p>
      </fieldset>

      <div className="field details-field">
        <span>Details</span>
        <TagEditor tags={draft.tags} onChange={(tags) => setDraft((current) => ({ ...current, tags }))} />
      </div>
    </div>
  );
}

function ItemViewer({ item, onClose, onSave, onDelete }) {
  const closeButtonRef = useRef(null);
  const samplingCanvasRef = useRef(null);
  const shakeTimerRef = useRef(null);
  const [sampling, setSampling] = useState(null);
  const [sampleStatus, setSampleStatus] = useState("");
  const [palette, setPalette] = useState(item.palette || []);
  const [draft, setDraft] = useState({ name: item.name || "", part: item.part, color: item.color || "#9a9286", secondaryColor: item.secondaryColor || null, tags: [...(item.tags || [])] });
  const [shaking, setShaking] = useState(false);
  const [closeBlocked, setCloseBlocked] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const [modeledZoom, setModeledZoom] = useState(false);
  const type = TYPE_MAP[item.part]?.singular || "Wardrobe item";
  useEffect(() => { setSaveStatus(""); }, [item.id]);
  const hasModeledImage = Boolean(item.modeledImage);
  const pieceRotation = useMemo(() => {
    const hash = [...item.id].reduce((total, character) => total + character.charCodeAt(0), 0);
    return `${(hash % 9) - 4}deg`;
  }, [item.id]);

  const isDirty = useMemo(() => {
    const normalizedTags = (tags) => tags.map((tag) => tag.trim()).filter(Boolean);
    return JSON.stringify({
      name: draft.name.trim(),
      part: draft.part,
      color: draft.color?.toLowerCase() || null,
      secondaryColor: draft.secondaryColor?.toLowerCase() || null,
      tags: normalizedTags(draft.tags),
    }) !== JSON.stringify({
      name: (item.name || "").trim(),
      part: item.part,
      color: item.color?.toLowerCase() || null,
      secondaryColor: item.secondaryColor?.toLowerCase() || null,
      tags: normalizedTags(item.tags || []),
    });
  }, [draft, item]);

  const nudgeUnsaved = useCallback(() => {
    setCloseBlocked(true);
    setShaking(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => setShaking(true));
    });
    clearTimeout(shakeTimerRef.current);
    shakeTimerRef.current = setTimeout(() => setShaking(false), 420);
  }, []);

  const requestClose = useCallback(() => {
    if (isDirty) nudgeUnsaved();
    else onClose();
  }, [isDirty, nudgeUnsaved, onClose]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        if (sampling) setSampling(null);
        else requestClose();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    document.body.classList.add("viewer-open");
    closeButtonRef.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.classList.remove("viewer-open");
      clearTimeout(shakeTimerRef.current);
    };
  }, [requestClose, sampling]);

  useEffect(() => {
    if (!isDirty) setCloseBlocked(false);
  }, [isDirty]);

  useEffect(() => {
    setModeledZoom(false);
    setSampling(null);
    setSampleStatus("");
    setPalette(item.palette || []);
    setDraft({ name: item.name || "", part: item.part, color: item.color || "#9a9286", secondaryColor: item.secondaryColor || null, tags: [...(item.tags || [])] });
  }, [item]);

  const cancelEditing = () => {
    setDraft({ name: item.name || "", part: item.part, color: item.color || "#9a9286", secondaryColor: item.secondaryColor || null, tags: [...(item.tags || [])] });
    setSampling(null);
    setSampleStatus("");
    onClose();
  };

  const saveEditing = async () => {
    const errorMessage = await onSave({ ...item, ...draft, name: draft.name.trim(), tags: draft.tags.map((tag) => tag.trim()).filter(Boolean) });
    if (errorMessage) {
      setSaveStatus(errorMessage);
      return;
    }
    setSampling(null);
    setSaveStatus("Changes saved.");
  };

  const handleImageLoad = (event) => {
    samplingCanvasRef.current = buildSamplingCanvas(event.currentTarget);
    const extracted = extractPalette(event.currentTarget);
    setPalette([...new Set([...(item.palette || []), ...extracted])].slice(0, 5));
  };

  const handleImageClick = (event) => {
    if (!sampling || !samplingCanvasRef.current) return;
    const color = sampleImageColor(event.currentTarget, samplingCanvasRef.current, event);
    if (!color) {
      setSampleStatus("That spot is transparent—try directly on the garment.");
      return;
    }
    const targetField = sampling === "secondary" ? "secondaryColor" : "color";
    setDraft((current) => ({ ...current, [targetField]: color }));
    setPalette((current) => [color, ...current.filter((existing) => existing.toLowerCase() !== color.toLowerCase())].slice(0, 5));
    setSampleStatus(`Sampled ${color} as the ${sampling} color.`);
    setSampling(null);
  };

  const garmentArtwork = (
    <div
      className={`viewer-art${hasModeledImage ? " viewer-art-floating" : ""}${sampling ? " sampling" : ""}`}
      style={hasModeledImage ? { "--piece-rotation": pieceRotation } : undefined}
    >
      <img
        src={item.image}
        alt={`Selected ${type.toLowerCase()}`}
        loading="eager"
        decoding="async"
        onLoad={handleImageLoad}
        onClick={handleImageClick}
      />
      {sampling && <span className="sample-hint">Click garment to sample</span>}
    </div>
  );

  return (
    <>
    <div className="viewer-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && requestClose()}>
    <div className="viewer-entry">
    <aside className={`viewer editing${hasModeledImage ? " has-modeled-image" : ""}${shaking ? " shake" : ""}`} role="dialog" aria-modal="true" aria-label="Selected wardrobe item">
      <button className="viewer-icon-close" type="button" onClick={requestClose} aria-label="Close viewer" ref={closeButtonRef}>
        <X size={24} weight="light" aria-hidden="true" />
      </button>

      {hasModeledImage ? (
        <div className="modeled-hero">
          <button type="button" className="modeled-hero__zoom" onClick={() => setModeledZoom(true)} aria-label="Enlarge modeled image" title="Click to enlarge">
            <img
              className="modeled-hero-photo"
              src={item.modeledImage}
              alt={`${draft.name || type} worn by a model`}
              loading="eager"
              decoding="async"
            />
            <span className="photo-zoom-hint"><MagnifyingGlassPlus size={13} aria-hidden="true" /> Click to enlarge</span>
          </button>
          <div className="viewer-heading modeled-heading">
            <div>
              <h2>{draft.name || TYPE_MAP[draft.part]?.singular}</h2>
            </div>
          </div>
          {garmentArtwork}
        </div>
      ) : (
        <>
          <div className="viewer-heading">
            <div>
              <h2>{draft.name || TYPE_MAP[draft.part]?.singular}</h2>
            </div>
          </div>
          {garmentArtwork}
        </>
      )}

      <div className="viewer-details editing">
        <ItemEditor
          draft={draft}
          setDraft={(updater) => { setSaveStatus(""); setDraft(updater); }}
          palette={palette}
          sampling={sampling}
          setSampling={setSampling}
          sampleStatus={sampleStatus}
        />

        {closeBlocked && <p className="unsaved-notice" role="status">Save or cancel changes before closing.</p>}
        {saveStatus && <p className="unsaved-notice" role="status">{saveStatus}</p>}

        <div className="viewer-actions">
          <button className="delete-button" type="button" onClick={() => onDelete(item.id)}>
            <Trash size={15} weight="regular" aria-hidden="true" /> Delete
          </button>
          <span className="action-spacer" />
          <button className="secondary-button" type="button" onClick={cancelEditing}>Cancel</button>
          <button className="primary-button" type="button" onClick={saveEditing}>
            <Check size={15} weight="bold" aria-hidden="true" /> Save
          </button>
        </div>
      </div>
    </aside>
    </div>
    </div>
    {modeledZoom && <ImageLightbox src={item.modeledImage} alt={`${draft.name || type} worn by a model`} onClose={() => setModeledZoom(false)} />}
    </>
  );
}

export function App() {
  const [items, setItems] = useState([]);
  const [outfits, setOutfits] = useState([]);
  const [activeType, setActiveType] = useState("all");
  const [selectedColor, setSelectedColor] = useState(null);
  const swatchStripRef = useRef(null);
  const [canScrollColors, setCanScrollColors] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedOutfitId, setSelectedOutfitId] = useState(null);
  const [selecting, setSelecting] = useState(false);
  const [pickedIds, setPickedIds] = useState([]);
  const [outfitName, setOutfitName] = useState("");
  const [outfitBarError, setOutfitBarError] = useState("");
  const [outfitSaving, setOutfitSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState(readInitialTheme);
  const [referenceVersion, setReferenceVersion] = useState(0);

  useEffect(() => { applyTheme(theme); }, [theme]);

  useEffect(() => {
    fetch("/api/import/wardrobe", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load the wardrobe.");
        return response.json();
      })
      .then(setItems)
      .catch((requestError) => setError(requestError.message))
      .finally(() => setLoading(false));
    fetch("/api/import/outfits", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : []))
      .then((loaded) => { if (Array.isArray(loaded)) setOutfits(loaded); })
      .catch(() => {});
  }, []);

  const hasGeneratingOutfit = outfits.some((outfit) => outfit.status === "generating");
  useEffect(() => {
    if (!hasGeneratingOutfit) return undefined;
    const timer = setInterval(() => {
      fetch("/api/import/outfits", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((loaded) => { if (Array.isArray(loaded)) setOutfits(loaded); })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [hasGeneratingOutfit]);

  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const selectedItem = items.find((item) => item.id === selectedId) || null;
  const selectedOutfit = outfits.find((outfit) => outfit.id === selectedOutfitId) || null;
  const selectedOutfitPieces = selectedOutfit ? selectedOutfit.itemIds.map((id) => itemsById.get(id)).filter(Boolean) : [];

  const categoryItems = useMemo(() => {
    return activeType === "all" || activeType === "outfits" ? items : items.filter((item) => item.part === activeType);
  }, [activeType, items]);

  const visibleItems = useMemo(() => {
    const filtered = selectedColor
      ? categoryItems.filter((item) => matchesColorFamily(item.color, selectedColor))
      : categoryItems;
    return [...filtered].sort((a, b) => {
      if (activeType === "all") {
        const typeDifference = (TYPE_ORDER[a.part] ?? 99) - (TYPE_ORDER[b.part] ?? 99);
        if (typeDifference) return typeDifference;
      }
      return a.id.localeCompare(b.id);
    });
  }, [categoryItems, activeType, selectedColor]);

  const chooseType = (typeId) => {
    if (selecting && typeId === "outfits") return;
    setActiveType(typeId);
    setSelectedId(null);
  };

  const startSelecting = () => {
    setSelecting(true);
    setSelectedId(null);
    setSelectedOutfitId(null);
    setPickedIds([]);
    setOutfitName("");
    setOutfitBarError("");
    if (activeType === "outfits") setActiveType("all");
  };

  const cancelSelecting = useCallback(() => {
    setSelecting(false);
    setPickedIds([]);
    setOutfitName("");
    setOutfitBarError("");
    setOutfitSaving(false);
  }, []);

  const togglePicked = (id) => {
    setOutfitBarError("");
    setPickedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  };

  const openItemFromGrid = (id) => {
    if (selecting) togglePicked(id);
    else setSelectedId(id);
  };

  const saveNewOutfit = async (generateAfter) => {
    setOutfitSaving(true);
    setOutfitBarError("");
    try {
      const response = await fetch("/api/import/outfits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: outfitName.trim() || "Untitled outfit", itemIds: pickedIds }),
      });
      const created = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(created.error || "Could not save the outfit.");
      setOutfits((current) => [...current, created]);
      cancelSelecting();
      setActiveType("outfits");
      if (generateAfter) {
        const result = await generateOutfitFor(created.id, "");
        const nextOutfit = result.outfit || { ...created, status: "failed", error: result.error };
        setOutfits((current) => current.map((outfit) => outfit.id === created.id ? nextOutfit : outfit));
        setSelectedOutfitId(created.id);
      }
    } catch (requestError) {
      setOutfitBarError(requestError.message);
      setOutfitSaving(false);
    }
  };

  const saveOutfitDetails = async (id, fields) => {
    try {
      const response = await fetch(`/api/import/outfits/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      const saved = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(saved.error || "Could not save the outfit.");
      setOutfits((current) => current.map((outfit) => outfit.id === saved.id ? saved : outfit));
      return "";
    } catch (requestError) {
      return requestError.message;
    }
  };

  const deleteOutfitById = async (id) => {
    try {
      const response = await fetch(`/api/import/outfits/${id}`, { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error("Could not delete the outfit.");
      setOutfits((current) => current.filter((outfit) => outfit.id !== id));
      setSelectedOutfitId(null);
      return "";
    } catch (requestError) {
      return requestError.message;
    }
  };

  async function generateOutfitFor(id, prompt) {
    try {
      const response = await fetch(`/api/import/outfits/${id}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      const value = await response.json().catch(() => ({}));
      if (!response.ok) return { error: value.error || "Could not generate the modeled photo.", outfit: null };
      return { error: "", outfit: value };
    } catch (requestError) {
      return { error: requestError.message, outfit: null };
    }
  }

  const handleGenerateFromViewer = async (id, prompt) => {
    const result = await generateOutfitFor(id, prompt);
    if (result.outfit) setOutfits((current) => current.map((outfit) => outfit.id === id ? result.outfit : outfit));
    return result.error;
  };

  const saveItem = async (updatedItem) => {
    try {
      const response = await fetch(`/api/import/wardrobe/${updatedItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: updatedItem.name,
          part: updatedItem.part,
          color: updatedItem.color,
          secondaryColor: updatedItem.secondaryColor,
          tags: updatedItem.tags,
        }),
      });
      const saved = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(saved.error || "Could not save the item.");
      setItems((current) => current.map((item) => item.id === saved.id ? saved : item));
      return "";
    } catch (requestError) {
      return requestError.message;
    }
  };

  const deleteItem = async (id) => {
    try {
      const response = await fetch(`/api/import/wardrobe/${id}`, { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error("Could not delete the imported item.");
    } catch (requestError) {
      setError(requestError.message);
      return;
    }
    setItems((current) => current.filter((item) => item.id !== id));
    setSelectedId(null);
  };

  const addImportedItem = useCallback((newItem) => {
    setItems((current) => current.some((item) => item.id === newItem.id) ? current : [...current, newItem]);
  }, []);

  const attachImportedModeledImage = useCallback((jobId, modeledImage) => {
    const id = `import-${jobId}`;
    setItems((current) => current.map((item) => item.id === id ? { ...item, modeledImage } : item));
  }, []);

  const showingOutfits = activeType === "outfits" && !selecting;
  const selectedSwatch = COLOR_SWATCHES.find((swatch) => swatch.id === selectedColor) || null;
  const colorFilterShown = !showingOutfits && !loading && !error && items.length > 0;

  const checkColorScroll = useCallback(() => {
    const el = swatchStripRef.current;
    setCanScrollColors(Boolean(el) && el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    if (!colorFilterShown) return undefined;
    checkColorScroll();
    window.addEventListener("resize", checkColorScroll);
    return () => window.removeEventListener("resize", checkColorScroll);
  }, [colorFilterShown, checkColorScroll]);

  return (
    <div className={`app-shell${selectedItem ? " has-selection" : ""}`}>
      <main className={`gallery-pane${colorFilterShown && !selecting ? " has-color-filter" : ""}`}>
        <header className="gallery-header">
          <div className="gallery-meta-row">
            <p className="piece-count">
              {showingOutfits
                ? `${outfits.length} ${outfits.length === 1 ? "outfit" : "outfits"}`
                : selectedSwatch
                  ? `${visibleItems.length} of ${categoryItems.length} ${categoryItems.length === 1 ? "piece" : "pieces"}`
                  : `${items.length} ${items.length === 1 ? "piece" : "pieces"}`}
            </p>
            <div className="header-actions">
              <button type="button" className="create-outfit-button" onClick={startSelecting} disabled={selecting || !items.length}>Create outfit</button>
              <HeaderMenu theme={theme} onThemeChange={setTheme} onReferenceChange={() => setReferenceVersion((v) => v + 1)} />
            </div>
          </div>
          <nav className="category-nav" aria-label="Filter wardrobe by item type">
            {NAV_TYPES.map((type) => (
              <button
                key={type.id}
                type="button"
                className={activeType === type.id && !selecting ? "active" : ""}
                onClick={() => chooseType(type.id)}
                aria-pressed={activeType === type.id}
                disabled={selecting && type.id === "outfits"}
              >
                {type.label}
              </button>
            ))}
          </nav>
          {colorFilterShown && (
            <div className="color-filter" role="group" aria-label="Filter wardrobe by color">
              <div className="color-filter-top">
                <span className="color-filter-label">Color</span>
                <span className="color-filter-status" aria-live="polite">
                  {selectedSwatch ? <strong>{selectedSwatch.label}</strong> : "All colors"}
                </span>
              </div>
              <div className={`color-filter-scroll${canScrollColors ? " has-more-colors" : ""}`}>
                <div
                  className="color-filter-swatches"
                  ref={swatchStripRef}
                  onScroll={checkColorScroll}
                >
                  <button
                    type="button"
                    className="color-filter-swatch color-filter-none"
                    aria-pressed={!selectedColor}
                    aria-label="All colors"
                    title="All colors"
                    onClick={() => setSelectedColor(null)}
                  />
                  {COLOR_SWATCHES.map((swatch) => {
                    const active = selectedColor === swatch.id;
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        className="color-filter-swatch"
                        style={{ backgroundColor: swatch.hex }}
                        aria-pressed={active}
                        aria-label={swatch.label}
                        title={swatch.label}
                        onClick={() => setSelectedColor(active ? null : swatch.id)}
                      />
                    );
                  })}
                </div>
                {canScrollColors && (
                  <button
                    type="button"
                    className="color-filter-more"
                    aria-label="More colors"
                    title="More colors"
                    onClick={() => swatchStripRef.current?.scrollBy({ left: 180 })}
                  >
                    <CaretRight size={13} weight="bold" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}
        </header>

        {selecting && (
          <OutfitSelectionBar
            count={pickedIds.length}
            name={outfitName}
            onNameChange={setOutfitName}
            busy={outfitSaving}
            error={outfitBarError}
            onCancel={cancelSelecting}
            onSave={() => saveNewOutfit(false)}
            onSaveAndGenerate={() => saveNewOutfit(true)}
          />
        )}

        {error && <p className="status error">{error}</p>}
        {!error && loading && <p className="status">Loading wardrobe</p>}
        {!error && !loading && !items.length && <p className="status empty">Drop, paste, or add a photo to import your first piece.</p>}

        {showingOutfits && !loading && !error && (
          outfits.length ? (
            <section className="gallery-grid" aria-label="Saved outfits">
              {outfits.map((outfit) => (
                <OutfitGalleryItem
                  key={outfit.id}
                  outfit={outfit}
                  pieces={outfit.itemIds.map((id) => itemsById.get(id)).filter(Boolean)}
                  onOpen={(id) => { setSelectedId(null); setSelectedOutfitId(id); }}
                />
              ))}
            </section>
          ) : items.length ? <p className="status empty">No outfits saved yet — click “Create outfit” above to combine pieces.</p> : null
        )}

        {!showingOutfits && !!items.length && visibleItems.length > 0 && (
          <section
            className={`gallery-grid${selecting ? " is-picking" : ""}`}
            aria-label={`${TYPE_MAP[activeType]?.label || "All"} wardrobe items${selectedSwatch ? ` filtered by ${selectedSwatch.label}` : ""}`}
          >
            {visibleItems.map((item) => (
              <GalleryItem
                key={item.id}
                item={item}
                selected={selecting ? pickedIds.includes(item.id) : selectedId === item.id}
                onOpen={openItemFromGrid}
              />
            ))}
          </section>
        )}

        {!showingOutfits && !!items.length && !loading && !error && visibleItems.length === 0 && (
          <div className="gallery-empty">
            <p className="gallery-empty-message">
              {selectedSwatch
                ? `No ${selectedSwatch.label.toLowerCase()} pieces in ${activeType === "all" ? "your wardrobe" : (TYPE_MAP[activeType]?.label || "this category").toLowerCase()}`
                : `No items in ${(TYPE_MAP[activeType]?.label || "this category").toLowerCase()} yet`}
            </p>
            {selectedSwatch && (
              <button type="button" className="secondary-button" onClick={() => setSelectedColor(null)}>
                Clear color filter
              </button>
            )}
          </div>
        )}
      </main>

      {selectedItem && !selecting && <ItemViewer item={selectedItem} onClose={() => setSelectedId(null)} onSave={saveItem} onDelete={deleteItem} />}
      {selectedOutfit && (
        <OutfitViewer
          key={selectedOutfit.id}
          outfit={selectedOutfit}
          pieces={selectedOutfitPieces}
          onClose={() => setSelectedOutfitId(null)}
          onSave={saveOutfitDetails}
          onDelete={deleteOutfitById}
          onGenerate={handleGenerateFromViewer}
        />
      )}
      <WardrobeImportFlow onGarmentApproved={addImportedItem} onModeledApproved={attachImportedModeledImage} referenceVersion={referenceVersion} />
    </div>
  );
}
