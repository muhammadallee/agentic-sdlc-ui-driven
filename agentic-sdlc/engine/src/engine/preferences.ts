/** Settings an owner can change while the service runs. Gate rules, limits and the other immutable controls stay in policy.yaml. */
import { z } from 'zod';

export interface Preferences {
  /** Approval of a gate waits until every document it covers has been read. */
  require_documents_viewed: boolean;
}

export const PreferencesPatch = z.strictObject({ require_documents_viewed: z.boolean().optional() });

export interface GateViews {
  /** Whether approval waits for the documents to be read. */
  required: boolean;
  gate: string | null;
  documents: { path: string; viewed: boolean }[];
}
