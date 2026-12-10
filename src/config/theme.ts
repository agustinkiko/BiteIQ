/**
 * OpenBowl design tokens: "Shared Table", from the Penpot file's Tokens board
 * (page "Shared Table — Build-out"). Warm cream canvas, brick-to-apricot
 * gradients for actions and hero cards, Fraunces for headlines and big
 * numbers, DM Sans for everything else.
 *
 * Gradient rules from that board: gradients go on buttons, the snap button,
 * selected segments, hero cards, sign-in and big progress fills. Never on body
 * text, icons, borders, errors or data colors (those only fade within one hue).
 */
export const colors = {
  /** Flat stand-in for the canvas gradient, e.g. behind navigator transitions. */
  background: "#FBF6EE",
  backgroundElevated: "#FFFDF9",
  surface: "#FFFDF9",
  /** "Surface 2": quiet filled controls, e.g. a secondary button. */
  surfaceRaised: "#F3EADC",
  /** "Track": unfilled meters, segmented tracks, chip fills. */
  surfaceMuted: "#EFE4D4",
  track: "#EFE4D4",
  ink: "#2B1E16",
  muted: "#7A6658",
  subtle: "#B4A394",
  /** Disabled glyphs and inactive tab icons. */
  faint: "#C9BDB2",
  border: "#EADFCF",
  borderStrong: "#DCCFB9",
  /** Flat stand-in for the action gradient (focus rings, links, spinners). */
  primary: "#C2502F",
  primaryBright: "#EE9A55",
  /** Tinted fill behind a selected chip or the shared-recipe badge. */
  primarySoft: "#F8DED3",
  primaryLine: "#E9A58C",
  /** Text on the soft tint. */
  primaryDeep: "#9A3A1E",
  onPrimary: "#FFFFFF",
  /** Muted text on the sunset gradient. */
  onSunsetMuted: "#FBE0D5",
  /** Sage: the only "good" color, used sparingly. */
  accent: "#5E7D4A",
  success: "#5E7D4A",
  successDeep: "#3F5A31",
  successSoft: "#E4EDD9",
  /** Over target is warm grey, never red. */
  warning: "#7A6658",
  warningSoft: "#F3EADC",
  danger: "#A93C25",
  onDanger: "#FFFFFF",
  dangerSoft: "#F8DED3",
  scrim: "#2B1E1666"
};

/** Data colors. They only ever encode nutrients or meals, never UI state. */
export const dataColors = {
  protein: "#9C5B8F",
  carbs: "#E3A73C",
  fat: "#4F8A8B",
  breakfast: "#E3A73C",
  lunch: "#D9663A",
  dinner: "#9C5B8F",
  snack: "#4F8A8B",
  water: "#4F8A8B",
  exercise: "#5E7D4A"
};

/** Two or three colors plus a direction, ready for `expo-linear-gradient`. */
export type Gradient = {
  colors: readonly [string, string, ...string[]];
  start: { x: number; y: number };
  end: { x: number; y: number };
};

const diagonal = { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } };
const vertical = { start: { x: 0.5, y: 0 }, end: { x: 0.5, y: 1 } };

export const gradients = {
  /** Hero cards: today's calories, the daily target. */
  sunset: { colors: ["#A93C25", "#D9663A", "#EFA25E"], ...diagonal },
  /** Buttons, the snap button, selected segments, the 1-tap +. */
  action: { colors: ["#B5432A", "#E8864C"], ...diagonal },
  /** Welcome and sign-in header. */
  welcome: { colors: ["#A93C25", "#D35E37", "#ECA05D"], ...vertical },
  /** Screen background: a whisper, top to bottom. */
  canvas: { colors: ["#FDF9F3", "#F6E6D2"], ...vertical },
  /** Cards: a whisper, top to bottom. */
  surface: { colors: ["#FFFEFB", "#FBF2E6"], ...vertical },
  /** The camera and the photo behind "Check it": a warm dark table. */
  camera: { colors: ["#5A3A2A", "#2B1E16"], ...vertical }
} satisfies Record<string, Gradient>;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32
};

/** Badge 11, chip 19, card 22, button 28 (from the Tokens board). */
export const radius = {
  sm: 8,
  md: 14,
  badge: 11,
  lg: 19,
  chip: 19,
  xl: 22,
  card: 22,
  button: 28,
  pill: 999
};

/**
 * Cards carry a 1px line and the surface gradient, not a shadow. Shadows are
 * only for things that float: the snap button, sheets and toasts.
 */
export const elevation = {
  card: {
    borderWidth: 1,
    borderColor: colors.border
  },
  raised: {
    shadowColor: "#6B3516",
    shadowOpacity: 0.16,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6
  }
};

/**
 * Display sizes use Fraunces 600 (Display XL 40/44, L 30/36, M 24/30).
 * The rest use DM Sans: title 17/24, body 15/22, small 13/18.
 */
export const typography = {
  display: 40,
  title: 30,
  h1: 24,
  h2: 17,
  h3: 16,
  body: 15,
  small: 13,
  tiny: 12
};

export type TypographyVariant = keyof typeof typography;

/** Variants set in Fraunces. Everything else is DM Sans. */
export const displayVariants: readonly TypographyVariant[] = ["display", "title", "h1"];

export const fonts = {
  "400": "DMSans_400Regular",
  "500": "DMSans_500Medium",
  "600": "DMSans_600SemiBold",
  "700": "DMSans_700Bold",
  "800": "DMSans_700Bold"
} as const;

export const displayFont = "Fraunces_600SemiBold";

export const motion = {
  /** Snappy press feedback. */
  press: { damping: 18, stiffness: 420, mass: 0.6 },
  /** Settling movement: sliding thumbs, expanding panels. */
  settle: { damping: 20, stiffness: 190, mass: 0.9 },
  fast: 180,
  base: 280,
  /** Progress fills — slow enough to read as "filling up". */
  fill: 900,
  stagger: 55
};

export const layout = {
  /** Reading column for phone-style screens on tablets and desktop. */
  maxContentWidth: 680,
  /** Forms and sign-in read best narrower. */
  maxFormWidth: 460,
  /** At or above this width, dashboards switch to two columns. */
  wideBreakpoint: 760,
  /** Below this width, rings and headline numbers step down a size. */
  compactBreakpoint: 360
};
