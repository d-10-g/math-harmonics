export const MFT_VIEWS = [
  ['flight', 'Prism flight'],
  ['fan', 'Chroma fan'],
  ['landscape', 'Pitch landscape'],
] as const;

export type MftView = typeof MFT_VIEWS[number][0];

// Both the relief and its desktop orbit use this frame. Looking below the
// relief's local horizon would show only the bottom of the plinth.
export const LANDSCAPE_ROTATION: [number, number, number] = [0.53, -0.19, -0.035];
