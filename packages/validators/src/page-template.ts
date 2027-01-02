import { z } from "zod";

const id = z.string().cuid();

// Templates (knowledge FRD, FR-23 to FR-26): six built-ins and up to 100
// workspace templates (pages marked as templates).
export const BUILT_IN_TEMPLATES = ["proposal", "meeting-notes", "project-spec", "retrospective", "one-on-one", "weekly-update"] as const;
export type BuiltInTemplateKey = (typeof BUILT_IN_TEMPLATES)[number];
export const TEMPLATE_NAME_MAX = 80;
export const TEMPLATE_DESCRIPTION_MAX = 200;
export const WORKSPACE_TEMPLATES_MAX = 100;

// A built-in key, or a workspace template's page id.
export const templateKeySchema = z.union([z.enum(BUILT_IN_TEMPLATES), id]);

const templateName = z.string().trim().min(1, "Name the template.").max(TEMPLATE_NAME_MAX);
const templateDescription = z.string().trim().max(TEMPLATE_DESCRIPTION_MAX);

export const listTemplatesInputSchema = z.object({ workspaceId: id });

export const previewTemplateInputSchema = z.object({ workspaceId: id, key: templateKeySchema });

export const saveTemplateInputSchema = z.object({
  pageId: id,
  name: templateName,
  description: templateDescription.optional(),
});

export const updateTemplateInputSchema = z.object({
  templateId: id,
  name: templateName.optional(),
  description: templateDescription.nullable().optional(),
}).refine((value) => value.name !== undefined || value.description !== undefined, { message: "Change the name or the description." });

export const templateRefInputSchema = z.object({ templateId: id });

// FR-24: {{date}} and {{me}} are filled in the member's time zone. With
// pageId, the template fills that empty page (its chips, FR-26) instead of
// creating a new one.
export const createPageFromTemplateInputSchema = z.object({
  workspaceId: id,
  key: templateKeySchema,
  parentId: id.nullable().optional(),
  private: z.boolean().default(false),
  pageId: id.optional(),
});

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export type TemplateItem = {
  // The built-in key or the template page's id.
  key: string;
  builtIn: boolean;
  name: string;
  description: string | null;
  icon: string | null;
  createdBy: { id: string | null; label: string } | null;
  updatedAt: Date | null;
  can: { edit: boolean; delete: boolean };
};

export type TemplatePreview = {
  key: string;
  name: string;
  icon: string | null;
  // ProseMirror JSON in the page schema (lib/pages/schema), read-only.
  content: unknown;
};

export type ListTemplatesInput = z.infer<typeof listTemplatesInputSchema>;
export type SaveTemplateInput = z.infer<typeof saveTemplateInputSchema>;
export type UpdateTemplateInput = z.infer<typeof updateTemplateInputSchema>;
export type CreatePageFromTemplateInput = z.infer<typeof createPageFromTemplateInputSchema>;
