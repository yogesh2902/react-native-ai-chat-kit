/**
 * Series colors, in a fixed order checked for color-blind readers: neighbors stay apart on both
 * a light and a dark background. Use them in order; never cycle or reorder.
 */
export const CHART_COLORS = {
  light: ['#257DE0', '#F47230', '#00B894', '#F2A600', '#EE7FAC', '#008A17', '#6A4CE2', '#EC4647'],
  dark: ['#338CED', '#E76624', '#00A888', '#D28E05', '#E24D8B', '#0AAC23', '#9887EF', '#EB6263'],
} as const;
