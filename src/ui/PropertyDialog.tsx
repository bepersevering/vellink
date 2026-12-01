/**
 * Document properties editor (G2).
 *
 * Frontmatter is the only place where structured metadata lives, but until now it was a
 * read-only card: changing `tags` or adding a `status` meant switching to the source view.
 * This dialog edits the same YAML through a form and writes back through `writeFrontmatter`,
 * which keeps every untouched line (comments, key order, quoting, nested maps) byte-identical.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import {
  readProperties,
  writeFrontmatter,
  type ParsedFrontmatter,
  type PropertyType,
  type PropertyValue,
} from "../core/frontmatter";
import { Icon } from "./Icon";

interface Props {
  open: boolean;
  /** Current document source; only the frontmatter block is rewritten. */
  source: string;
  /** Called with the new source when the user saves. */
  onSave: (nextSource: string) => void;
  onClose: () => void;
}

interface Draft {
  id: string;
  key: string;
  type: PropertyType;
  /** Everything is edited as text; typed on save. */
  value: string;
  raw: string[];
  comment?: string;
  dirty: boolean;
}

const EDITABLE_TYPES: PropertyType[] = ["text", "number", "boolean", "date", "list", "tags"];

let draftSeq = 0;
const nextDraftId = () => `p${++draftSeq}`;

function toDraftText(type: PropertyType, value: PropertyValue): string {
  if (Array.isArray(value)) return value.join(", ");
  if (type === "boolean") return value ? "true" : "false";
  return String(value);
}

function toValue(type: PropertyType, text: string): PropertyValue {
  switch (type) {
    case "number": {
      const parsed = Number(text);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    case "boolean":
      return text === "true";
    case "list":
    case "tags":
      return text
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    default:
      return text;
  }
}

export function PropertyDialog({ open, source, onSave, onClose }: Props) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [others, setOthers] = useState<ParsedFrontmatter["others"]>([]);
  const [error, setError] = useState<string | null>(null);
  const firstInput = useRef<HTMLInputElement | null>(null);

  // Re-parse whenever the dialog opens (never while typing: that would reset the form).
  useEffect(() => {
    if (!open) return;
    const parsed = readProperties(source);
    setDrafts(
      parsed.entries.map((entry) => ({
        id: nextDraftId(),
        key: entry.key,
        type: entry.type,
        value: entry.type === "raw" ? "" : toDraftText(entry.type, entry.value),
        raw: entry.raw,
        comment: entry.comment,
        dirty: false,
      })),
    );
    setOthers(parsed.others);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-parse on open
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const rawYaml = useMemo(() => {
    const block = readProperties(source);
    return block.entries
      .filter((entry) => entry.type === "raw")
      .map((entry) => entry.raw.join("\n"))
      .join("\n");
  }, [source]);

  if (!open) return null;

  const update = (id: string, patch: Partial<Draft>) => {
    setDrafts((list) =>
      list.map((draft) => (draft.id === id ? { ...draft, ...patch, dirty: true } : draft)),
    );
    setError(null);
  };

  const addRow = () => {
    const draft: Draft = {
      id: nextDraftId(),
      key: "",
      type: "text",
      value: "",
      raw: [],
      dirty: true,
    };
    setDrafts((list) => [...list, draft]);
    window.setTimeout(() => firstInput.current?.focus(), 0);
  };

  const remove = (id: string) => setDrafts((list) => list.filter((draft) => draft.id !== id));

  const save = () => {
    const seen = new Set<string>();
    for (const draft of drafts) {
      const key = draft.key.trim();
      if (!key) {
        setError(t("props.errorEmptyKey"));
        return;
      }
      if (key.includes(":") || key.includes("#")) {
        setError(t("props.errorBadKey", { key }));
        return;
      }
      if (seen.has(key.toLowerCase())) {
        setError(t("props.errorDuplicate", { key }));
        return;
      }
      seen.add(key.toLowerCase());
    }

    const parsed: ParsedFrontmatter = {
      entries: drafts.map((draft) => ({
        key: draft.key.trim(),
        type: draft.type,
        value: draft.type === "raw" ? draft.raw.join("\n") : toValue(draft.type, draft.value),
        raw: draft.raw,
        comment: draft.comment,
        dirty: draft.dirty,
      })),
      others,
    };
    onSave(writeFrontmatter(source, parsed));
  };

  const valueControl = (draft: Draft) => {
    if (draft.type === "boolean") {
      return (
        <label className="prop-check">
          <input
            type="checkbox"
            checked={draft.value === "true"}
            onChange={(event) => update(draft.id, { value: event.target.checked ? "true" : "false" })}
          />
          <span>{draft.value === "true" ? t("props.yes") : t("props.no")}</span>
        </label>
      );
    }
    if (draft.type === "raw") {
      return (
        <div className="prop-raw" title={t("props.rawHint")}>
          <code>{draft.raw.slice(1).join("\n") || draft.raw.join("\n")}</code>
        </div>
      );
    }
    return (
      <input
        className="prop-input"
        type={draft.type === "number" ? "number" : draft.type === "date" ? "date" : "text"}
        value={draft.value}
        placeholder={
          draft.type === "list" || draft.type === "tags" ? t("props.listPlaceholder") : undefined
        }
        onChange={(event) => update(draft.id, { value: event.target.value })}
      />
    );
  };

  return (
    <div className="export-backdrop" onMouseDown={onClose}>
      <div
        className="export-dialog prop-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("props.title")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("props.title")}</strong>
            <span className="export-sub">{t("props.subtitle")}</span>
          </div>
          <button
            className="export-close"
            onClick={onClose}
            aria-label={t("props.cancel")}
            title={t("props.cancel")}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="prop-body">
          {drafts.length === 0 && <p className="prop-empty">{t("props.empty")}</p>}

          {drafts.map((draft, index) => (
            <div className="prop-row" key={draft.id}>
              <input
                ref={index === drafts.length - 1 ? firstInput : undefined}
                className="prop-key"
                value={draft.key}
                placeholder={t("props.keyPlaceholder")}
                readOnly={draft.type === "raw"}
                onChange={(event) => update(draft.id, { key: event.target.value })}
                aria-label={t("props.key")}
              />
              <select
                className="prop-type"
                value={draft.type}
                disabled={draft.type === "raw"}
                onChange={(event) =>
                  update(draft.id, { type: event.target.value as PropertyType })
                }
                aria-label={t("props.type")}
                title={draft.type === "raw" ? t("props.rawHint") : t("props.type")}
              >
                {draft.type === "raw" && <option value="raw">{t("props.typeRaw")}</option>}
                {EDITABLE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`props.type.${type}`)}
                  </option>
                ))}
              </select>
              <div className="prop-value">{valueControl(draft)}</div>
              <button
                className="prop-del"
                onClick={() => remove(draft.id)}
                title={t("props.delete")}
                aria-label={t("props.delete")}
              >
                <Icon name="trash" />
              </button>
            </div>
          ))}

          {rawYaml && (
            <p className="prop-note" title={rawYaml}>
              {t("props.rawNote")}
            </p>
          )}
          {error && <p className="prop-error">{error}</p>}
        </div>

        <footer className="prop-foot">
          <button className="service-btn" onClick={addRow}>
            <Icon name="plus" /> {t("props.add")}
          </button>
          <span className="prop-spacer" />
          <button className="service-btn" onClick={onClose}>
            {t("props.cancel")}
          </button>
          <button className="service-btn primary" onClick={save}>
            {t("props.save")}
          </button>
        </footer>
      </div>
    </div>
  );
}
