// The rename the name-count oracle cannot see: `buildLabel` is imported as
// `label` and the alias, not the declaration name, is what callers write.
import label from './util';

export { label };
