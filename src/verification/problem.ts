export type ScriptPath = readonly (string | number)[];

/** A verification failure at a script path such as `scenes.1.headline` (zero-based, as Zod reports). */
export interface VerificationProblem {
  path: ScriptPath;
  message: string;
  /** Set when the problem is a figure that maps to no claim: the figure as written. */
  unbackedNumber?: string;
}

/** `path: message`, the form fed back to the model and logged. */
export function formatProblem(problem: VerificationProblem): string {
  return `${problem.path.length === 0 ? '<root>' : problem.path.join('.')}: ${problem.message}`;
}

/** Visits every leaf of a scene's `data` with its path. */
export function forEachLeaf(node: unknown, path: ScriptPath, visit: (path: ScriptPath, value: unknown) => void): void {
  if (Array.isArray(node)) node.forEach((child, i) => forEachLeaf(child, [...path, i], visit));
  else if (typeof node === 'object' && node !== null) for (const [key, child] of Object.entries(node)) forEachLeaf(child, [...path, key], visit);
  else visit(path, node);
}
