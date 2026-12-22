export interface PaperBrightness { enabled: boolean; gamma: number }
export const DEFAULT_PAPER_BRIGHTNESS: Readonly<PaperBrightness> = { enabled: true, gamma: 1.25 };

/** Kept outside layout recipes and edit fingerprints: paper never changes geometry. */
export function readPaperBrightness(settings: unknown): PaperBrightness {
  const value = (settings as { paper_brightness?: Partial<PaperBrightness> } | null)?.paper_brightness;
  return {
    enabled: typeof value?.enabled === 'boolean' ? value.enabled : true,
    gamma: typeof value?.gamma === 'number' && Number.isFinite(value.gamma)
      ? Math.round(Math.min(1.8, Math.max(1, value.gamma)) * 20) / 20 : 1.25,
  };
}

export function storePaperBrightness(project: { print_settings?: unknown }, value: PaperBrightness) {
  const prior = project.print_settings;
  project.print_settings = {
    ...(prior && typeof prior === 'object' && !Array.isArray(prior) ? prior : {}),
    paper_brightness: readPaperBrightness({ paper_brightness: value }),
  };
}
