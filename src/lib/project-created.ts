import { createEmitter } from "@/lib/emitter";

const created = createEmitter<[projectId: string, sourceId: string | null]>();

export const onProjectCreated = created.subscribe;

export function projectCreated(projectId: string, sourceId: string | null = null): void {
  created.emit(projectId, sourceId);
}

export async function announceCreated(project: Promise<string>, sourceId: string | null = null): Promise<string> {
  const projectId = await project;
  projectCreated(projectId, sourceId);
  return projectId;
}
