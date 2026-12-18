import type { User } from "../types.ts";

export type SourceParams = Record<string, string | number | boolean>;

/**
 * A named, typed connection to the web app's data. Engineers register sources;
 * builder users only pick them, so they never write raw HTTP.
 */
export interface DataSource {
  ref: string;
  title: string;
  description: string;
  /** JSON Schema of the output, used for binding autocomplete. */
  schema: Record<string, unknown>;
  /** Representative output used for sample previews and publish-time validation. */
  readonly sample: unknown;
  fetch(ctx: { user: User; params: SourceParams }): Promise<unknown>;
  /** Change-signal keys (e.g. `hotel:h_mirador`) that make this source's data stale. */
  subscriptionKeys(params: SourceParams, user: User): string[];
}
