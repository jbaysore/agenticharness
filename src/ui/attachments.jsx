import React, { useRef, useState } from "react";
import { api } from "./api.mjs";
import { Icon } from "./components.jsx";

export const MAX_ATTACHMENTS = 10;
const MAX_FILE_SIZE = 20 * 1024 * 1024;

// One upload path for the composer and answer boxes. Pasted images get a
// screenshot name so several pastes stay distinct.
export function uploadAttachment(projectId, file, pasted = false) {
  if (file.size > MAX_FILE_SIZE)
    return Promise.reject(
      new Error(`${file.name} is too large. Files must be 20 MB or smaller.`),
    );
  const name =
    pasted && file.type.startsWith("image/")
      ? `Screenshot-${Date.now()}-${file.name || "image.png"}`
      : file.name || "attachment";
  return api(`/api/projects/${projectId}/attachments`, file, "POST", {
    "X-Harness-Filename": encodeURIComponent(name),
  });
}

export function Attachments({ files = [], onRemove, disabled = false }) {
  if (!files.length) return null;
  return (
    <ul
      className="attachments"
      aria-label={onRemove ? "Attached files" : "Message attachments"}
    >
      {files.map((file) => (
        <li key={file.id} className="attachment">
          <a href={file.url} target="_blank" rel="noreferrer" title={file.name}>
            {file.type?.startsWith("image/") ? (
              <img src={file.url} alt={file.name} />
            ) : (
              <Icon name="file" size={22} />
            )}
            <span>
              <strong>{file.name}</strong>
              <small>
                {file.size < 1024
                  ? `${file.size} B`
                  : file.size < 1024 * 1024
                    ? `${Math.ceil(file.size / 1024)} KB`
                    : `${(file.size / (1024 * 1024)).toFixed(1)} MB`}
              </small>
            </span>
          </a>
          {onRemove && (
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove ${file.name}`}
              disabled={disabled}
              onClick={() => onRemove(file.id)}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

const mobileInput = () =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

// A response box that behaves like the composer: attach, drop or paste files,
// Enter sends and Shift+Enter adds a line.
export function AttachmentField({
  projectId,
  value,
  onChange,
  files = [],
  onFiles,
  disabled = false,
  onSubmit,
  ...textarea
}) {
  const [uploading, setUploading] = useState(false),
    [dragging, setDragging] = useState(false),
    [problem, setProblem] = useState(""),
    picker = useRef(null),
    field = useRef(null),
    latest = useRef(files);
  latest.current = files;
  const attachable = Boolean(projectId && onFiles);
  const locked = disabled || uploading;
  async function attach(list, pasted = false) {
    if (!attachable || locked || !list.length) return;
    if (latest.current.length + list.length > MAX_ATTACHMENTS) {
      setProblem(`Attach up to ${MAX_ATTACHMENTS} files per answer.`);
      return;
    }
    setProblem("");
    setUploading(true);
    try {
      for (const file of list) {
        try {
          const saved = await uploadAttachment(projectId, file, pasted);
          latest.current = [...latest.current, saved];
          onFiles(latest.current);
        } catch (e) {
          setProblem(e.message);
        }
      }
    } finally {
      setUploading(false);
      field.current?.focus();
    }
  }
  return (
    <div
      className={"answer-field" + (dragging ? " dragging" : "")}
      onDragOver={(e) => {
        if (!attachable || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        if (!locked) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!attachable || !e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        attach(Array.from(e.dataTransfer.files));
      }}
    >
      <Attachments
        files={files}
        disabled={locked}
        onRemove={
          attachable
            ? (id) => onFiles(files.filter((f) => f.id !== id))
            : undefined
        }
      />
      {uploading && (
        <div className="attachment-status" role="status">
          Uploading files…
        </div>
      )}
      {dragging && <div className="attachment-status">Drop files to attach</div>}
      <textarea
        {...textarea}
        ref={field}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          const pasted = Array.from(e.clipboardData.files);
          if (!attachable || !pasted.length) return;
          e.preventDefault();
          const text = e.clipboardData.getData("text/plain");
          if (text) {
            const el = e.currentTarget;
            onChange(
              el.value.slice(0, el.selectionStart) +
                text +
                el.value.slice(el.selectionEnd),
            );
          }
          attach(pasted, true);
        }}
        onKeyDown={(e) => {
          if (
            onSubmit &&
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing &&
            (!mobileInput() || e.ctrlKey || e.metaKey)
          ) {
            e.preventDefault();
            if (!uploading) onSubmit();
          }
        }}
      />
      {attachable && (
        <div className="answer-field-controls">
          <input
            type="file"
            ref={picker}
            className="attachment-input"
            aria-label="Upload files"
            multiple
            disabled={locked}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = "";
              attach(picked);
            }}
          />
          <button
            type="button"
            className="icon-button attach-button"
            aria-label="Attach files"
            title="Attach files or paste a screenshot · Up to 10 files, 20 MB each"
            disabled={locked || files.length >= MAX_ATTACHMENTS}
            onClick={() => picker.current?.click()}
          >
            <Icon name="attach" size={16} />
          </button>
          {problem && (
            <span className="error-text" role="alert">
              {problem}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
