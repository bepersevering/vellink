/** Host-rendered plugin settings. Plugins declare data; this file owns every DOM element. */

import { t } from "../i18n";
import type { PluginSettingField } from "../core/plugin/runtime";

interface Props {
  fields: readonly PluginSettingField[];
  onChange: (pluginId: string, key: string, value: boolean | string | number) => void;
}

export function PluginSettings({ fields, onChange }: Props) {
  if (fields.length === 0) return null;
  return (
    <section className="set-row plugin-settings">
      <div className="set-head">
        <span className="set-label">{t("settings.pluginSettings")}</span>
      </div>
      <p className="set-hint">{t("settings.pluginSettingsHint")}</p>
      {fields.map((field) => {
        const { schema, pluginId, value } = field;
        const id = `ps-${schema.key.replace(/[^a-zA-Z0-9]/g, "-")}`;
        return (
          <div className="plugin-setting" key={schema.key}>
            <label htmlFor={id}>
              <span>{schema.title}</span>
              <small>{field.pluginName}</small>
            </label>
            {schema.type === "boolean" ? (
              <input
                id={id}
                type="checkbox"
                checked={Boolean(value)}
                onChange={(event) => onChange(pluginId, schema.key, event.target.checked)}
              />
            ) : schema.type === "number" ? (
              <input
                id={id}
                type="number"
                value={Number(value)}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) onChange(pluginId, schema.key, next);
                }}
              />
            ) : schema.type === "select" ? (
              <select
                id={id}
                value={String(value)}
                onChange={(event) => onChange(pluginId, schema.key, event.target.value)}
              >
                {(schema.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={id}
                type="text"
                value={String(value)}
                onChange={(event) => onChange(pluginId, schema.key, event.target.value)}
              />
            )}
            {schema.hint && <p className="set-hint">{schema.hint}</p>}
          </div>
        );
      })}
    </section>
  );
}
