export const SKIES = [
  ['polar', 'Polar night'],
  ['ember', 'Ember horizon'],
  ['lagoon', 'Moonlit lagoon'],
  ['classic', 'Studio dome'],
] as const;
export type Sky = typeof SKIES[number][0];
