/**
 * A deliberate crash, used to prove the boundaries work.
 *
 * A boundary that has never caught anything is a hope. The plugin layer in particular has no code
 * path that fails on demand, so there is no way to verify "one broken plugin panel leaves the rest
 * of the window alive" without something that throws on purpose. The diagnostics panel arms a
 * slot, this blows up on the next render pass.
 *
 * The probe owns its own trigger (it listens for `CRASH_ARM_EVENT` and re-renders itself) rather
 * than relying on an app-wide re-render: that is the difference between "arm and watch" and "arm,
 * then hope something else happens to re-render". It also cannot be defeated by React bailing out
 * on unchanged element references.
 *
 * The slot stays armed until the boundary that caught it calls `clearCrash` — see `shouldCrash`
 * for why burning the arm on the first throw would make the injection invisible.
 */

import { useEffect, useState } from "react";
import { CRASH_ARM_EVENT, shouldCrash } from "../core/diagnostics";

interface Props {
  /** Same identity the enclosing boundary reports under, e.g. `editor` or `plugin:webdav`. */
  slot: string;
  /** Answer to the shared wildcard arm. Only plugin probes should, so they cannot shadow others. */
  any?: boolean;
}

export function FaultProbe({ slot, any = false }: Props): null {
  const [, bump] = useState(0);

  useEffect(() => {
    const onArm = () => bump((value) => value + 1);
    window.addEventListener(CRASH_ARM_EVENT, onArm);
    return () => window.removeEventListener(CRASH_ARM_EVENT, onArm);
  }, []);

  if (!shouldCrash(slot, any)) return null;
  throw new Error(`Fault injection: ${slot}`);
}
