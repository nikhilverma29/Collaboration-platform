import { z } from "zod";

// -----------------------------------------------------------------------------
// Project
// -----------------------------------------------------------------------------

export const createProjectSchema = z.object({
  name: z.string().min(1, "Project name is required").max(100),
  key: z.string().trim().min(2).max(6).regex(/^[A-Za-z0-9]+$/).optional(),
  description: z.string().max(500).optional(),
});

export const updateProjectSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  key: z.string().trim().min(2).max(6).regex(/^[A-Za-z0-9]+$/).optional(),
  description: z.string().max(500).optional(),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

// -----------------------------------------------------------------------------
// Column
// -----------------------------------------------------------------------------

export const createColumnSchema = z.object({
  name: z.string().min(1, "Column name is required").max(80),
  position: z.number().int().min(0).optional(),
});

export const updateColumnSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  position: z.number().int().min(0).optional(),
});

export type CreateColumnInput = z.infer<typeof createColumnSchema>;
export type UpdateColumnInput = z.infer<typeof updateColumnSchema>;
