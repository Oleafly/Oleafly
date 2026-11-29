const awaiting = new Set<string>();

export function openMainWhenItArrives(projectId: string): void {
  awaiting.add(projectId);
}

export function mainArrivesLater(projectId: string): boolean {
  return awaiting.delete(projectId);
}
