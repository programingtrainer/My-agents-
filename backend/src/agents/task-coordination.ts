export type ParallelPlanStep = { parallelGroup: number };

export function buildTaskDependencies(steps: ParallelPlanStep[]): Array<{ sequence: number; dependsOn: number[] }> {
  return steps.map((step, index) => ({
    sequence: index + 1,
    dependsOn: steps
      .map((candidate, candidateIndex) => ({ sequence: candidateIndex + 1, parallelGroup: candidate.parallelGroup }))
      .filter((candidate) => candidate.parallelGroup < step.parallelGroup)
      .map((candidate) => candidate.sequence)
  }));
}

export function isActiveTaskStatus(status: string): boolean {
  return status === "queued" || status === "planning" || status === "running" || status === "cancelling";
}

export function canRequestTaskCancellation(status: string): boolean {
  return status === "queued" || status === "planning" || status === "running";
}

export function isTerminalWorkflowStatus(status: string): boolean {
  return status === "complete" || status === "errored" || status === "terminated";
}

export function areTaskDependenciesComplete(
  dependencies: number[],
  statuses: Map<number, string>
): boolean {
  return dependencies.every((sequence) => statuses.get(sequence) === "completed");
}
