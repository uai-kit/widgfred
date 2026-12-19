import { randomBytes } from "node:crypto";
import {
  FAMILIES,
  TEMPLATES,
  validateDefinitionChanges,
  WidgetDefinitionSchema,
  type Family,
  type ValidationIssue,
  type WidgetDefinition,
} from "@widgfred/schema";
import type { Db } from "../db.ts";
import type { EventLog } from "../events.ts";
import { hasErrors, HttpError, notFound, zodIssuesToValidation } from "../http.ts";
import type { Resolver } from "../resolver/index.ts";
import { iso, type Clock, type User } from "../types.ts";
import type { Pipeline } from "./pipeline.ts";
import type { SnapshotService } from "./snapshots.ts";

export interface DefinitionSummary {
  id: string;
  name: string;
  description?: string;
  draftUpdatedAt: string;
  publishedVersion: number | null;
  families: Family[];
}

const familiesOf = (d: WidgetDefinition): Family[] => FAMILIES.filter((f) => d.families[f]);

/** Schema check only. The server owns `version`, so a client-sent value is dropped. */
export function parseDefinition(input: unknown): { definition?: WidgetDefinition; issues: ValidationIssue[] } {
  const parsed = WidgetDefinitionSchema.safeParse(input);
  if (!parsed.success) return { issues: zodIssuesToValidation(parsed.error.issues) };
  const { version: _version, ...definition } = parsed.data;
  return { definition, issues: [] };
}

export function createDefinitionService(deps: {
  db: Db; events: EventLog; clock: Clock; resolver: Resolver; snapshots: SnapshotService; pipeline: Pipeline;
}) {
  const { db, events, clock, resolver, snapshots, pipeline } = deps;

  const requireDefinition = (user: User, id: string) => {
    const row = db.getDefinition(id);
    if (!row || row.userId !== user.id) throw notFound("definition");
    return row;
  };

  function validDraft(input: unknown): WidgetDefinition {
    const { definition, issues } = parseDefinition(input);
    if (!definition) throw new HttpError(400, "invalid_definition", "the definition does not match the schema", issues);
    return definition;
  }

  /** Stores `content` as version n+1, resolves live snapshots and pushes to devices that placed it. */
  async function commitVersion(user: User, content: WidgetDefinition): Promise<number> {
    // Read and insert with no await in between, so two publishes can't claim the same number.
    const version = (db.latestVersion(content.id) ?? 0) + 1;
    const published = { ...content, version };
    db.insertVersion(content.id, version, published, iso(clock.now()));
    events.record("definition.published", { definitionId: content.id, detail: { version } });

    // A failing live resolve is logged by the snapshot service and keeps the previous snapshot; it doesn't undo the publish.
    const { changed } = await snapshots.refresh(user, { definitionId: content.id, userId: user.id, version, content: published });
    // Push only when a render tree changed: an identical republish would cost iOS push budget for a 304.
    if (changed.length > 0) pipeline.notifyDevices(user, content.id, "definition.published");
    return version;
  }

  return {
    list(user: User): DefinitionSummary[] {
      return db.listDefinitions(user.id).map((row) => ({
        id: row.id,
        name: row.draft.name,
        ...(row.draft.description !== undefined && { description: row.draft.description }),
        draftUpdatedAt: row.draftUpdatedAt,
        publishedVersion: db.latestVersion(row.id),
        families: familiesOf(row.draft),
      }));
    },

    create(user: User, body: Record<string, unknown>): WidgetDefinition {
      const id = `wd_${randomBytes(5).toString("hex")}`;
      let source: unknown = body;
      if (typeof body.templateId === "string") {
        source = TEMPLATES.find((t) => t.id === body.templateId);
        if (!source) throw new HttpError(400, "unknown_template", `no template "${body.templateId}"`);
      }
      const draft = validDraft({ ...(source as object), id });
      db.insertDefinition(user.id, draft, iso(clock.now()));
      return draft;
    },

    get(user: User, id: string) {
      return { draft: requireDefinition(user, id).draft, publishedVersion: db.latestVersion(id) };
    },

    update(user: User, id: string, body: Record<string, unknown>): WidgetDefinition {
      requireDefinition(user, id);
      if (body.id !== undefined && body.id !== id) {
        throw new HttpError(400, "invalid_definition", "the body `id` must match the URL");
      }
      const draft = validDraft({ ...body, id });
      db.updateDraft(id, draft, iso(clock.now()));
      return draft;
    },

    remove(user: User, id: string): void {
      requireDefinition(user, id);
      db.deleteDefinition(id);
    },

    versions(user: User, id: string) {
      requireDefinition(user, id);
      return db.listVersions(id);
    },

    /** Validates against the schema and the sources' sample data; any error blocks the publish with 422. */
    async publish(user: User, id: string): Promise<{ version: number; issues: ValidationIssue[] }> {
      const { draft } = requireDefinition(user, id);
      const { definition, issues } = parseDefinition(draft);
      if (definition) {
        const sample = await resolver.resolve({ definition, version: 0, user, data: "sample", screens: {} });
        issues.push(...sample.issues);
        // The resolver reports some of these too (per family): list each issue once.
        const seen = new Set(issues.map((i) => JSON.stringify([i.level, i.family, i.screen, i.path, i.message])));
        for (const issue of validateDefinitionChanges(definition)) {
          if (!seen.has(JSON.stringify([issue.level, issue.family, issue.screen, issue.path, issue.message]))) issues.push(issue);
        }
      }
      if (hasErrors(issues) || !definition) {
        throw new HttpError(422, "invalid", "the definition has errors and was not published", issues);
      }
      return { version: await commitVersion(user, definition), issues };
    },

    /** Republishes an old version's content as a new version, and makes it the draft so a later publish doesn't undo it. */
    async rollback(user: User, id: string, version: unknown): Promise<{ version: number }> {
      requireDefinition(user, id);
      const old = typeof version === "number" ? db.getVersion(id, version) : undefined;
      if (!old) throw notFound("version");
      const { version: _version, ...content } = old;
      db.updateDraft(id, content, iso(clock.now()));
      return { version: await commitVersion(user, content) };
    },
  };
}

export type DefinitionService = ReturnType<typeof createDefinitionService>;
