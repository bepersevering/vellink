/** ActiveSession: which document is on screen. One setter, one notifier, no document mutation. */

import type { WorkspaceDoc, WorkspaceState } from "./state";

export class ActiveSession {
  constructor(private readonly state: WorkspaceState) {}

  get activeId(): string | null {
    return this.state.active;
  }

  setActive(id: string): boolean {
    if (!this.state.docs.some((doc) => doc.id === id) || this.state.active === id) return false;
    this.state.active = id;
    this.state.notify();
    return true;
  }

  activeDoc(): WorkspaceDoc | null {
    return this.state.active
      ? (this.state.docs.find((doc) => doc.id === this.state.active) ?? null)
      : null;
  }
}
