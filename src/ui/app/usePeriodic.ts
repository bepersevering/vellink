/**
 * Periodic-note creation: one command opens today's note (or reuses it) with a generated source.
 *
 * Kept as a hook because document creation needs the live Workspace via `createDoc`; all date
 * arithmetic stays in `core/periodic` and is unit-tested there. Localised weekday labels are
 * injected by the caller so this module does not become a second i18n hub.
 */

import { useCallback } from "react";
import {
  interpolate,
  periodicDoc,
  periodicSource,
  type Period,
  type TemplateContext,
} from "../../core/periodic";
import type { DocTemplate } from "../../core/templates";
import type { useWorkspace } from "./useWorkspace";

type CreateDoc = ReturnType<typeof useWorkspace>["createDoc"];

/** Template with variables expanded for the current moment — used by the preview dialog. */
export function resolvedTemplate(
  source: string,
  title: string | undefined,
  labels: Record<string, string>,
  now = new Date(),
): string {
  const ctx: TemplateContext = { now, ...(title ? { title } : {}), labels };
  return interpolate(source, ctx);
}

export function usePeriodic(createDoc: CreateDoc, findDoc: (title: string) => boolean) {
  return useCallback(
    async (period: Period, now = new Date()) => {
      const { id, title } = periodicDoc(period, now);
      if (findDoc(id)) return id;
      const source = periodicSource(period, now, { now });
      const template: DocTemplate = { id: `periodic:${period}:${id}`, name: title, source };
      await createDoc(template);
      return id;
    },
    [createDoc, findDoc],
  );
}
