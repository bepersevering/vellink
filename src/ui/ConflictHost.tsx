/** Thin host that binds the app model's conflict state to the resolver dialog. */
import { ConflictDialog } from "./ConflictDialog";
import type { AppModel } from "./app/model";
import type { ConflictResolution } from "../core/conflict-resolution";

interface Props {
  app: AppModel;
  resolve: (view: NonNullable<AppModel["conflict"]>, choice: ConflictResolution) => void;
}

export function ConflictHost({ app, resolve }: Props) {
  return (
    <ConflictDialog view={app.conflict} onResolve={resolve} onClose={() => app.setConflict(null)} />
  );
}
