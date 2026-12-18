// "Take me to the problem": focus the first field marked aria-invalid inside a region (DOM order = the order of the blockers).

/** Focuses the first invalid field under `root`; false when there is none. */
export function focusFirstInvalid(root: { querySelector: (selector: string) => { focus: (o?: FocusOptions) => void } | null } | null): boolean {
  const field = root?.querySelector('[aria-invalid="true"]');
  if (!field) return false;
  field.focus();
  return true;
}
