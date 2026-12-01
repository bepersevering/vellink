/**
 * Library search & replace panel (G3).
 *
 * Works on a snapshot of every document, so it can find text the user is not looking at,
 * group hits by document with one line of context, and replace across the whole library.
 * Replacement is never applied here: the panel hands per-document plans back to the App,
 * which routes each one through that document's own undo stack.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import {
  parseQuery,
  replaceInLibrary,
  searchLibrary,
  type LibraryDoc,
  type ReplacePlan,
} from "../core/library-search";
import { Icon } from "./Icon";

interface Props {
  open: boolean;
  /** Snapshot of the whole library; called whenever the query changes. */
  getDocs: () => LibraryDoc[];
  /** Tag index for `tag:` filters. */
  tagIndex: Map<string, string[]>;
  onOpenHit: (docId: string, offset: number) => void;
  onReplace: (plans: ReplacePlan[]) => void;
  onClose: () => void;
}

export function LibrarySearchDialog({
  open,
  getDocs,
  tagIndex,
  onOpenHit,
  onReplace,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setConfirming(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const result = useMemo(() => {
    if (!open || (!query.trim() && !parseQuery(query).tag)) return null;
    return searchLibrary(getDocs(), query, { regex, caseSensitive, wholeWord, tagIndex });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- snapshot is read on demand
  }, [open, query, regex, caseSensitive, wholeWord, tagIndex]);

  const parsed = parseQuery(query);
  const tagOnly = !parsed.text && Boolean(parsed.tag);

  if (!open) return null;

  const runReplace = () => {
    const plans = replaceInLibrary(getDocs(), query, replaceText, {
      regex,
      caseSensitive,
      wholeWord,
      tagIndex,
    });
    if (plans.length) onReplace(plans);
    setConfirming(false);
  };

  const optionButton = (active: boolean, label: string, onClick: () => void, title: string) => (
    <button
      className={`ls-opt ${active ? "on" : ""}`}
      onClick={onClick}
      title={title}
      aria-pressed={active}
    >
      {label}
    </button>
  );

  return (
    <div className="export-backdrop" onMouseDown={onClose}>
      <div
        className="export-dialog ls-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("search.title")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="export-head">
          <div className="export-heading">
            <strong>{t("search.title")}</strong>
            <span className="export-sub">{t("search.subtitle")}</span>
          </div>
          <button
            className="export-close"
            onClick={onClose}
            aria-label={t("search.close")}
            title={t("search.close")}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="ls-body">
          <div className="ls-row">
            <Icon name="search" />
            <input
              ref={inputRef}
              className="ls-input"
              value={query}
              placeholder={t("search.placeholder")}
              onChange={(event) => {
                setQuery(event.target.value);
                setConfirming(false);
              }}
            />
            {optionButton(caseSensitive, "Aa", () => setCaseSensitive((v) => !v), t("search.case"))}
            {optionButton(wholeWord, "ab", () => setWholeWord((v) => !v), t("search.whole"))}
            {optionButton(regex, ".*", () => setRegex((v) => !v), t("search.regex"))}
          </div>

          {result?.error === "regex" && <p className="ls-error">{t("search.badRegex")}</p>}

          {!result && <p className="ls-hint">{t("search.hint")}</p>}

          {result && result.total === 0 && !result.error && (
            <p className="ls-hint">{t("search.noResults", { query: parsed.text || query })}</p>
          )}

          {result && result.total > 0 && (
            <>
              <p className="ls-count">
                {tagOnly
                  ? t("search.tagCount", { docs: result.docs.length })
                  : t("search.resultCount", { count: result.total, docs: result.docs.length })}
                {result.filtered > 0 && ` · ${t("search.filtered", { count: result.filtered })}`}
                {result.capped ? ` · ${t("search.capped")}` : ""}
              </p>
              <div className="ls-results">
                {result.docs.map((doc) => (
                  <section className="ls-doc" key={doc.id}>
                    <header className="ls-doc-head">
                      <span className="ls-doc-title">{doc.title}</span>
                      {doc.count > 0 && <span className="ls-doc-count">{doc.count}</span>}
                    </header>
                    {doc.hits.map((hit) => (
                      <button
                        className="ls-hit"
                        key={`${doc.id}:${hit.start}`}
                        onClick={() => onOpenHit(doc.id, hit.start)}
                        title={t("search.openHit")}
                      >
                        <span className="ls-line">{hit.line}</span>
                        <span className="ls-text">
                          {hit.before}
                          <mark>{hit.match}</mark>
                          {hit.after}
                        </span>
                      </button>
                    ))}
                    {doc.count > doc.hits.length && (
                      <p className="ls-more">
                        {t("search.moreHits", { count: doc.count - doc.hits.length })}
                      </p>
                    )}
                  </section>
                ))}
              </div>
            </>
          )}
        </div>

        <footer className="ls-foot">
          <input
            className="ls-input ls-replace"
            value={replaceText}
            placeholder={t("search.replacePlaceholder")}
            onChange={(event) => {
              setReplaceText(event.target.value);
              setConfirming(false);
            }}
            disabled={tagOnly}
          />
          {confirming ? (
            <>
              <span className="ls-confirm">
                {t("search.confirm", { count: result?.total ?? 0 })}
              </span>
              <button className="service-btn" onClick={() => setConfirming(false)}>
                {t("search.cancel")}
              </button>
              <button className="service-btn primary" onClick={runReplace}>
                {t("search.confirmYes")}
              </button>
            </>
          ) : (
            <button
              className="service-btn primary"
              disabled={tagOnly || !result || result.total === 0}
              onClick={() => setConfirming(true)}
            >
              {t("search.replaceAll")}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
