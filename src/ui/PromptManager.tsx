/** Custom prompt template management for the AI panel. */

import { useState } from "react";
import { t } from "../i18n";
import type { PromptTemplate } from "../core/ai/prompts";

interface Props {
  prompts: readonly PromptTemplate[];
  onSave: (prompt: PromptTemplate) => void;
}

/** Built-in templates are read-only; only user templates can be added or edited. */
export function PromptManager({ prompts, onSave }: Props) {
  const custom = prompts.filter((prompt) => !prompt.builtin);
  const [editing, setEditing] = useState<PromptTemplate | null>(null);

  const blank = (): PromptTemplate => ({
    id: "",
    title: "",
    system: "",
    user: "{{text}}",
  });

  return (
    <div className="prompt-manager">
      <button className="service-btn" onClick={() => setEditing(blank())}>
        {t("service.ai.promptNew")}
      </button>

      {custom.length > 0 && (
        <div className="prompt-list">
          {custom.map((prompt) => (
            <button
              key={prompt.id}
              className="service-btn"
              onClick={() => setEditing({ ...prompt })}
            >
              {prompt.title}
            </button>
          ))}
        </div>
      )}

      {editing && (
        <div className="prompt-editor">
          <input
            value={editing.title}
            onChange={(event) => setEditing({ ...editing, title: event.target.value })}
            aria-label={t("service.ai.promptTitle")}
            placeholder={t("service.ai.promptTitle")}
          />
          <textarea
            value={editing.system}
            onChange={(event) => setEditing({ ...editing, system: event.target.value })}
            aria-label={t("service.ai.promptSystem")}
            placeholder={t("service.ai.promptSystem")}
          />
          <textarea
            value={editing.user}
            onChange={(event) => setEditing({ ...editing, user: event.target.value })}
            aria-label={t("service.ai.promptUser")}
            placeholder={t("service.ai.promptUser")}
          />
          <div className="service-actions">
            <button
              className="service-btn primary"
              onClick={() => {
                onSave(editing);
                setEditing(null);
              }}
            >
              {t("service.ai.promptSave")}
            </button>
            <button className="service-btn" onClick={() => setEditing(null)}>
              {t("service.ai.promptCancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
