/**
 * Plain-language, actionable help for the two hosted services and the plugin extension path.
 *
 * The services panel used to show only input boxes: users could fill them but had no idea what
 * the feature did, where to get credentials, or how to extend it. This guide is host-rendered
 * text (never plugin HTML) and opens inline so the explanation sits next to the control it
 * describes.
 */

import { useState } from "react";
import { t } from "../i18n";
import { Icon } from "./Icon";

export type GuideKind = "ai" | "dav" | "plugin";

const SECTIONS: Record<GuideKind, Array<{ title: string; body: string }>> = {
  ai: [
    { title: "guide.ai.what", body: "guide.ai.whatBody" },
    { title: "guide.ai.setup", body: "guide.ai.setupBody" },
    { title: "guide.ai.use", body: "guide.ai.useBody" },
    { title: "guide.ai.extend", body: "guide.ai.extendBody" },
    { title: "guide.ai.privacy", body: "guide.ai.privacyBody" },
  ],
  dav: [
    { title: "guide.dav.what", body: "guide.dav.whatBody" },
    { title: "guide.dav.setup", body: "guide.dav.setupBody" },
    { title: "guide.dav.use", body: "guide.dav.useBody" },
    { title: "guide.dav.conflict", body: "guide.dav.conflictBody" },
    { title: "guide.dav.alternatives", body: "guide.dav.alternativesBody" },
  ],
  plugin: [
    { title: "guide.plugin.what", body: "guide.plugin.whatBody" },
    { title: "guide.plugin.install", body: "guide.plugin.installBody" },
    { title: "guide.plugin.extend", body: "guide.plugin.extendBody" },
    { title: "guide.plugin.safety", body: "guide.plugin.safetyBody" },
  ],
};

export function ServiceGuide({ kind }: { kind: GuideKind }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="guide">
      <button
        className="guide-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        title={t("guide.title")}
      >
        <Icon name="eye" /> {t("guide.title")}
      </button>
      {open && (
        <div className="guide-body">
          {SECTIONS[kind].map((section) => (
            <div className="guide-item" key={section.title}>
              <strong>{t(section.title)}</strong>
              <p>{t(section.body)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
