import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatBytes, formatLimitBytes } from "../lib/format.js";
import { FREE_TIER_MAX_FILE_BYTES } from "../lib/app-store.js";
import { MAX_FILE_SIZE_BYTES } from "@sealdrop/shared";

interface Props {
  file: File | null;
  onFile: (f: File) => void;
  maxFileSizeBytes?: number;
  unlimited?: boolean;
}

export function FilePicker({ file, onFile, maxFileSizeBytes = FREE_TIER_MAX_FILE_BYTES, unlimited = false }: Props) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [sizeError, setSizeError] = useState(false);
  const [emptyError, setEmptyError] = useState(false);

  function pick(f: File) {
    if (f.size === 0) {
      setSizeError(false);
      setEmptyError(true);
      return;
    }
    if (!unlimited && f.size > MAX_FILE_SIZE_BYTES) {
      setEmptyError(false);
      setSizeError(true);
      return;
    }
    setEmptyError(false);
    setSizeError(false);
    onFile(f);
  }

  return (
    <div className="stack-sm">
      <div
        className={`file-picker${dragOver ? " file-picker--dragover" : ""}${file ? " file-picker--selected" : ""}`}
        role="button"
        tabIndex={0}
        aria-label={file ? t("filePicker.ariaSelected", { name: file.name }) : t("filePicker.ariaChoose")}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files[0];
          if (f) pick(f);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); }}
        />
        {file ? (
          <>
            <span className="file-picker__icon" aria-hidden="true">✓</span>
            <span className="file-picker__text">{file.name}</span>
            <span className="file-picker__hint">{formatBytes(file.size)} · {t("filePicker.tapToChange")}</span>
          </>
        ) : (
          <>
            <span className="file-picker__icon" aria-hidden="true">+</span>
            <span className="file-picker__text">{t("filePicker.tapToChoose")}</span>
            <span className="file-picker__hint">
              {unlimited ? t("filePicker.hintUnlimited") : t("filePicker.hint", { size: formatLimitBytes(maxFileSizeBytes) })}
            </span>
          </>
        )}
      </div>
      {emptyError && (
        <p className="hint" role="alert" style={{ color: "var(--de-error)" }}>
          {t("filePicker.emptyFile")}
        </p>
      )}
      {sizeError && !unlimited && (
        <p className="hint" role="alert" style={{ color: "var(--de-error)" }}>
          {t("filePicker.tooLarge", { size: formatBytes(MAX_FILE_SIZE_BYTES) })}
        </p>
      )}
    </div>
  );
}
