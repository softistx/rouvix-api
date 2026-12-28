import type { Operators, PlatformLog } from "@softistx/alxia-operators";

// The platform's operators and the log of what they do, over the app's own
// database (src/config/operators.ts). Passed explicitly, never defaulted
// below src/app.ts.
export interface PlatformOperators {
  operators: Operators;
  log: PlatformLog;
}
