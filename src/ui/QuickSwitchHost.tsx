/** Thin host that binds the G6 quick-switch hook to its dialog. */
import { QuickSwitchDialog } from "./QuickSwitchDialog";
import type { useQuickSwitch } from "./app/useQuickSwitch";

type Quick = ReturnType<typeof useQuickSwitch>;

interface Props {
  quick: Quick;
  /** Full note-jump callback (id, offset, length) from useTabs. */
  onOpen: (id: string, offset: number, length: number) => void;
}

export function QuickSwitchHost({ quick, onOpen }: Props) {
  return (
    <QuickSwitchDialog
      open={quick.open}
      docs={quick.docs}
      bookmarks={quick.bookmarks}
      recents={quick.recents}
      onOpen={(id, offset) => quick.openFromQuick(id, offset, onOpen)}
      onRemoveBookmark={quick.removeBookmarkById}
      onClose={() => quick.setOpen(false)}
    />
  );
}
