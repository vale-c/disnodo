import { z } from 'zod';
import { editorIds } from '@shared/editor';
import { workspaceNameLimit, type ProjectId, type WorkspaceId } from '@shared/workspace';

const workspaceId = z.uuid().transform((id) => id as WorkspaceId);
const projectId = z.uuid().transform((id) => id as ProjectId);
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const command = z.string().max(4_096);
// Never a command or a file.
const editor = z.enum(editorIds);

const filePath = z.string().min(1).max(4_096);
const branchName = z.string().min(1).max(4_096);

export const schemas = {
  none: z.tuple([]),
  diagnose: z.tuple([z.boolean().optional()]),
  workspace: z.tuple([workspaceId]),
  ship: z.tuple([workspaceId, z.string().max(20_000).nullable()]),
  // The manager refuses a path that leaves the checkout.
  file: z.tuple([workspaceId, filePath]),
  writeFile: z.tuple([workspaceId, filePath, z.string().max(4 * 1024 * 1024), fingerprint]),
  // The fingerprint of the changes the user agreed to lose.
  delete: z.tuple([workspaceId, z.string().max(128).nullable()]),
  project: z.tuple([projectId]),
  clone: z.tuple([z.string().min(1).max(2048)]),
  create: z.tuple([z.string().min(1).max(100)]),
  rename: z.tuple([workspaceId, z.string().max(workspaceNameLimit)]),
  move: z.tuple([workspaceId, z.enum(['start', 'end'])]),
  moveToProject: z.tuple([workspaceId, projectId]),
  openInEditor: z.tuple([workspaceId, editor]),
  newWorkspace: z.tuple([
    projectId.nullable(),
    z.strictObject({
      name: z.string().max(workspaceNameLimit),
      named: z.boolean().optional(),
      branch: z
        .discriminatedUnion('kind', [
          z.strictObject({
            kind: z.literal('new'),
            name: branchName.optional(),
            from: branchName.optional(),
          }),
          z.strictObject({ kind: z.literal('existing'), name: branchName }),
        ])
        .optional(),
    }),
  ]),
  save: z.tuple([
    projectId,
    z.object({
      setup: command,
      run: command,
      files: z.array(z.string().max(1_024)).max(100),
    }),
    fingerprint.nullable(),
  ]),
  approve: z.tuple([projectId, fingerprint]),
  output: z.tuple([workspaceId, z.number().int().nonnegative()]),
};
