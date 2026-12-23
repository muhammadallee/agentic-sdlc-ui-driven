/** Shared class strings, taken from the prototype's buttons and fields. */
const base = 'inline-flex items-center justify-center gap-xs font-label text-label rounded-md transition-colors duration-state-change cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed';
export const button = {
  primary: `${base} bg-primary enabled:hover:bg-primary-hover text-on-primary px-lg py-sm`,
  secondary: `${base} bg-surface border border-border enabled:hover:border-border-strong text-foreground px-md py-sm`,
  danger: `${base} bg-danger text-on-danger px-md py-sm enabled:hover:opacity-90`,
  /** For what a person is being waited for. */
  accent: `${base} bg-accent enabled:hover:opacity-95 text-on-accent px-lg py-sm`,
};
export const field = 'w-full bg-surface-sunken border border-border focus:border-foreground-subtle rounded-md p-md font-body text-body-sm text-foreground placeholder:text-foreground-muted';
export const card = 'bg-surface border border-border rounded-lg p-lg';
/** Every page fills the window: the columns inside it decide how lines stay readable. */
export const page = 'w-full p-lg md:p-xl 2xl:px-2xl flex flex-col gap-xl';
export const note = 'font-body text-body-sm text-foreground-muted';
export const sunken = 'bg-surface-sunken border border-border rounded-md p-md';

export const phaseLabels: Record<string, string> = {
  service_fit: 'Service advice',
  service_check: 'Service check',
  discovery: 'Existing system',
  requirements: 'Requirements',
  specify: 'Specification',
  clarify_apply: 'Apply clarifications',
  architecture_assess: 'Architecture assessment',
  architecture_design: 'Architecture design',
  planning: 'Planning',
  implementation: 'Implementation',
  verification: 'Verification',
  merge: 'Merge',
};
