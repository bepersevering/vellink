/** Thin host binding the app model's lock state to the refusal dialog. */
import { LockDialog } from "./LockDialog";
import type { AppModel } from "./app/model";

interface Props {
  app: AppModel;
  editCopy: (id: string) => void;
  closeDoc: (id: string) => void;
}

export function LockHost({ app, editCopy, closeDoc }: Props) {
  const id = app.lockDialogFor;
  const view = id ? app.locks[id] : null;
  const title = id ? (app.docs.find((doc) => doc.id === id)?.title ?? id) : "";
  const retry = () => {
    app.setLockDialogFor(null);
    app.setLockRetry((n) => n + 1);
  };

  return (
    <LockDialog
      view={view ?? null}
      title={title}
      onReadonly={() => app.setLockDialogFor(null)}
      onEditCopy={() => id && editCopy(id)}
      onRetry={retry}
      onClose={() => {
        app.setLockDialogFor(null);
        if (id) closeDoc(id);
      }}
    />
  );
}
