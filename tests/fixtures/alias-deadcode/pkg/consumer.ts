// Two occurrences of the alias `label` — the import side already counts one in
// barrel.ts; these calls are the evidence that the declaration is live.
import { label } from './barrel';

export function render(): string {
  return label(7);
}
