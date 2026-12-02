/** SideDrawer extension props assembled in one place so the composition root stays small. */

import type { LinkIndex } from "../core/links";
import type { DocSummary } from "../core/workspace";
import type { HostDoc } from "./app/useSyncFlow";

export interface DrawerExtras {
  getLibraryDocs: () => HostDoc[];
  onOpenMatch: (id: string, offset: number, length: number) => void;
  activeDocId: string | null;
  linkIndex: LinkIndex;
  docSummaries: readonly DocSummary[];
}

export function drawerExtras(
  activeDocId: string | null,
  linkIndex: LinkIndex,
  docSummaries: readonly DocSummary[],
  getLibraryDocs: () => HostDoc[],
  onOpenMatch: (id: string, offset: number, length: number) => void,
): DrawerExtras {
  return { activeDocId, linkIndex, docSummaries, getLibraryDocs, onOpenMatch };
}
