/**
 * Domain model for label designs.
 *
 * All geometry (x, y, width, height, border width/radius) is stored in
 * MILLIMETRES, which is the canonical unit. `LabelDesign.unit` only decides
 * which unit the editor shows and accepts — it never changes what is stored.
 * Typography (font size, letter spacing) is stored in POINTS, the usual unit
 * for print type.
 */

export type Unit = "mm" | "cm";

export type BorderStyle =
  | "none"
  | "solid"
  | "dashed"
  | "dotted"
  | "double"
  | "groove"
  | "ridge";

export interface Border {
  style: BorderStyle;
  /** mm */
  width: number;
  color: string;
  /** mm — corner radius */
  radius: number;
}

export type TextAlign = "left" | "center" | "right" | "justify";
/** How the last line of a justified paragraph is set: aligned like the rest of a ragged line, or justified too ("justify all lines"). */
export type TextAlignLast = "center" | "right" | "justify";

/** Where the text after a tab lines up against its stop. */
export type TabAlign = "left" | "center" | "right" | "decimal";

/** A paragraph's tab stop, as InDesign and Photoshop keep them. */
export interface TabStop {
  /** pt from the left edge of the text box. */
  position: number;
  align: TabAlign;
  /** Repeated to fill the space before the text ("." for dot leaders). Optional: unset means none. */
  leader?: string;
  /** The character a decimal tab lines up on. Optional: unset means ".". */
  decimal?: string;
}

/** The languages type can be hyphenated in (BCP 47). */
export type TypeLanguage = "en-US" | "en-GB" | "de" | "fr" | "es" | "nl";
export type VerticalAlign = "top" | "middle" | "bottom";
export type TextTransform = "none" | "uppercase" | "lowercase" | "capitalize";

export interface Typography {
  fontFamily: string;
  /** pt */
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  underline: boolean;
  color: string;
  align: TextAlign;
  verticalAlign: VerticalAlign;
  /** pt */
  letterSpacing: number;
  /** unitless multiplier */
  lineHeight: number;
  textTransform: TextTransform;
  /* Everything below is optional: older saves predate it, and unset means off / 0. */
  strikethrough?: boolean;
  /** Lowercase letters drawn as small capitals. */
  smallCaps?: boolean;
  /** pt — lifts the type above its baseline (negative lowers it). */
  baselineShift?: number;
  /** pt — space kept clear at the left edge of every paragraph. */
  indentLeft?: number;
  /** pt — space kept clear at the right edge of every paragraph. */
  indentRight?: number;
  /** pt — extra indent of each paragraph's first line (negative hangs it). */
  indentFirst?: number;
  /** pt — space above each paragraph. */
  spaceBefore?: number;
  /** pt — space below each paragraph. */
  spaceAfter?: number;
  /** With `align` "justify": how the last line of each paragraph is set. Optional: unset means aligned left. */
  alignLast?: TextAlignLast;
  /** Percent of the font's own word space (100 is as designed). Optional: unset means 100. */
  wordSpacing?: number;
  /** The language the words are in: what they are hyphenated by. Optional: unset means English (US). */
  language?: TypeLanguage;
  /** Break words at the end of a line, with a hyphen, where the language allows. Optional: unset means off. */
  hyphenate?: boolean;
  /** Only words of at least this many letters are hyphenated. Optional: unset means 6. */
  hyphenMinWord?: number;
  /** At least this many letters before a hyphen. Optional: unset means 2. */
  hyphenBefore?: number;
  /** At least this many letters after a hyphen. Optional: unset means 3. */
  hyphenAfter?: number;
  /** Words that start with a capital stay whole (names, often). Optional: unset means they are hyphenated too. */
  hyphenSkipCaps?: boolean;
  /** Tab stops, left to right. Optional: unset means the browser's own tabs. */
  tabs?: TabStop[];
}

/**
 * Character and paragraph styles (Window ▸ Styles): settings defined once,
 * kept on the document and applied to type layers. A layer keeps its own
 * typography — what it draws with — and the style it was given; changing a
 * style rewrites the settings it defines on every layer that uses it, and
 * leaves each layer's own changes (its overrides) in place.
 */
export interface TextStyle {
  id: string;
  name: string;
  /** The settings this style defines; every other one is left to the layer (or, for a paragraph style, to the style it is based on). */
  props: Partial<Typography>;
  /** A paragraph style this one starts from: what it doesn't set, it takes from there. Paragraph styles only. */
  basedOn?: string;
}

export interface TextStyles {
  /** Paragraph styles: any typography setting, the paragraph's included. */
  paragraph: TextStyle[];
  /** Character styles: character settings only (font, size, colour, …), applied over the paragraph style. */
  character: TextStyle[];
}

/** A colour label on a layer or group, as in Photoshop's Layers panel. */
export type LayerColorTag = "red" | "orange" | "yellow" | "green" | "blue" | "violet" | "gray";

export interface ElementBase {
  id: string;
  name: string;
  /** Colour label shown in the Layers panel. Optional: unset means none. */
  colorTag?: LayerColorTag;
  /** mm, from the label's top-left corner */
  x: number;
  /** mm, from the label's top-left corner */
  y: number;
  /** mm */
  width: number;
  /** mm */
  height: number;
  /** degrees, clockwise, about the element's centre */
  rotation: number;
  visible: boolean;
  /** The group this layer sits in, if any. Optional: older saves predate groups. */
  groupId?: string;
  /** percent, 100 = fully opaque. Optional: older saves predate it. */
  opacity?: number;
  /** A layer mask. Optional: older saves predate masks. */
  mask?: LayerMask;
  /**
   * Blending options and layer styles (Photoshop's Layer Style dialog).
   * Optional: older saves predate them, and unset means "normal, no styles".
   */
  layerStyle?: LayerStyle;
  /**
   * Mirror the layer left–right / top–bottom about its box centre. Images
   * mirror the picture inside their (cropped) frame; every other layer
   * mirrors as a whole. Optional: unset means not flipped.
   */
  flipX?: boolean;
  flipY?: boolean;
  /**
   * Width and height are linked: changing one scales the other to match, in
   * the panels and from the canvas handles. Optional: unset means free.
   */
  lockAspect?: boolean;
  /**
   * Skew, distort and perspective (Free Transform). Where the box's four
   * corners land — top-left, top-right, bottom-right, bottom-left — as
   * [x0, y0, x1, y1, x2, y2, x3, y3] in FRACTIONS of the box, before
   * rotation. The untransformed box is [0,0, 1,0, 1,1, 0,1]. Stored as
   * fractions so resizing the box keeps the shape. Optional: unset means a
   * plain rectangle.
   */
  distort?: number[];
  /** Free Transform ▸ Warp. Optional: unset means no warp. */
  warp?: Warp;
  /**
   * A vector mask: a resolution-independent path that clips the layer, as
   * in Photoshop. Applies together with the pixel mask. Optional: unset
   * means none.
   */
  vectorMask?: VectorMask;
  /**
   * Linked layers: layers that share a link id — the same layer repeated on
   * other designs — can take each other's edits (see lib/linkedLayers.ts).
   * Optional: unset means the layer stands alone.
   */
  linkId?: string;
  /**
   * The spot inks this layer prints in (see lib/spots): the whole layer, or
   * a shape's fill or stroke. At most one per part. Optional: unset means
   * the layer prints in process colour.
   */
  spots?: SpotAssignment[];
  /**
   * How the layer behaves in an auto layout frame (see lib/autoLayout): set
   * on the direct children of a group that has a `layout`, and dropped when
   * the layer leaves it. Optional: unset means not in a frame (or not yet
   * placed by one).
   */
  layoutItem?: LayoutItem;
}

/* -------------------------------------------------------------------------
 * Auto layout
 * ---------------------------------------------------------------------- */

export type LayoutDirection = "row" | "column";
/** Where things sit along an axis: at its start (left / top), its middle, or its end (right / bottom). */
export type LayoutAlign = "start" | "center" | "end";

/**
 * An auto layout frame: a group that arranges its direct children in a row
 * or a column, a set gap apart, inside its padding — and (unless a size is
 * fixed) is as large as what it holds. The frame draws nothing itself: it
 * places and sizes its children, so every renderer and export sees ordinary
 * layers where the frame put them.
 */
export interface AutoLayout {
  direction: LayoutDirection;
  /** mm between one child and the next. */
  gap: number;
  /** mm kept clear inside each edge. */
  padding: { top: number; right: number; bottom: number; left: number };
  /** Where children sit across the direction (in a row: top, middle, bottom). */
  align: LayoutAlign;
  /**
   * Where children sit along the direction when the frame is larger than
   * they need: packed to one end or the middle, or spread out evenly
   * ("between") with the gap as the least distance.
   */
  justify: LayoutAlign | "between";
  /** The frame's box on the label, mm. Kept up to date by the layout. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** "hug": as large as the children and padding need. "fixed": `width` / `height` as set. */
  widthMode: "hug" | "fixed";
  heightMode: "hug" | "fixed";
  /**
   * Which side stays where it is when a hugging frame changes size (text got
   * longer): its start, its middle or its end. Optional: unset means start —
   * the frame grows to the right and downwards.
   */
  anchorX?: LayoutAlign;
  anchorY?: LayoutAlign;
}

/** A layer (or nested group) taken out of its frame's flow and held to the frame's edges instead. */
export interface LayoutPin {
  /** Across: held to the left edge, the right, both (it stretches with the frame), or the middle. */
  h: "left" | "right" | "both" | "center";
  /** Down: the same, for top and bottom. */
  v: "top" | "bottom" | "both" | "center";
  /** mm from each edge of the frame to the same edge of the layer, as it was pinned. */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * A frame child's own say in the layout. A size left unset is fixed: the
 * layer keeps the size it has. "fill" stretches it over the room the frame
 * has on that axis; "hug" (paragraph text, for its height) makes it as tall
 * as its text at the width it has. `pin` takes it out of the flow.
 */
export interface LayoutItem {
  width?: "fill";
  height?: "fill" | "hug";
  pin?: LayoutPin;
}

/* -------------------------------------------------------------------------
 * Spot inks
 * ---------------------------------------------------------------------- */

/**
 * What an ink is, which decides how it separates by default: a flat colour,
 * a metallic, an opaque white, or a clear varnish (white and varnish
 * overprint what is beneath; the others knock it out).
 */
export type SpotInkKind = "spot" | "metallic" | "white" | "varnish";

/** A named spot ink ("PANTONE 186 C"): a plate of its own in separations. */
export interface SpotInk {
  id: string;
  /** The separation's name, as the print shop knows the ink. It names the plate in a PDF. */
  name: string;
  /** #rrggbb — how the ink shows on screen, and the process colour it falls back to where it isn't printed. */
  color: string;
  kind: SpotInkKind;
  /** Print over what is beneath instead of knocking it out. Optional: unset means the kind's default. */
  overprint?: boolean;
}

/** Which part of a layer prints in a spot ink. */
export type SpotPart = "layer" | "fill" | "stroke";

/** A process ink, by the plate it prints on. */
export type ProcessInkName = "cyan" | "magenta" | "yellow" | "black";

/**
 * One ink of a duotone: which ink it is, and the curve that says how much
 * of it prints for each grey of the picture.
 */
export interface DuotoneInk {
  /** A spot ink of the design, by id. Unset for a process ink. */
  inkId?: string;
  /** A process ink (the classic duotone is black and one spot colour). Unset for a spot ink. */
  process?: ProcessInkName;
  /**
   * Darkness in, ink out, both 0–255: [0, 0] is paper, [255, 255] the
   * darkest grey printing as solid ink. A spline through the points, as
   * Curves is. Paper always stays paper: the curve starts at no ink.
   */
  curve: CurvePoint[];
}

/**
 * Image ▸ Mode ▸ Duotone: the design printed as a greyscale picture in one
 * to four inks (monotone, duotone, tritone, quadtone), in print order.
 */
export interface Duotone {
  inks: DuotoneInk[];
}

export interface SpotAssignment {
  inkId: string;
  /** "layer": all the layer draws. "fill" and "stroke": a shape's fill or its border only. */
  part: SpotPart;
  /** percent of solid ink, 1–100. Optional: unset means 100. */
  tint?: number;
}

/* -------------------------------------------------------------------------
 * Vector paths (Pen tools, Paths panel, shape layers, vector masks)
 * ---------------------------------------------------------------------- */

/**
 * One anchor of a Bézier path. `in` and `out` are the direction handles
 * (absolute, in the same space as the anchor); a missing handle sits on
 * the anchor, which makes that side of the anchor a straight segment.
 */
export interface PathPoint {
  x: number;
  y: number;
  in?: { x: number; y: number };
  out?: { x: number; y: number };
  /**
   * A smooth point: its two handles stay in line, so moving one swings the
   * other. Unset is a corner point, whose handles move independently.
   */
  smooth?: boolean;
  /** Placed by the Curvature Pen: its handles follow its neighbours automatically. */
  auto?: boolean;
}

/**
 * How a path component combines with the components beneath it (earlier in
 * the list), as Photoshop's path operations: Combine Shapes, Subtract Front
 * Shape, Intersect Shape Areas and Exclude Overlapping Shapes.
 */
export type PathOp = "combine" | "subtract" | "intersect" | "exclude";

/** One component (subpath) of a path. */
export interface Subpath {
  points: PathPoint[];
  closed: boolean;
  op: PathOp;
}

export interface VectorPath {
  subpaths: Subpath[];
}

/**
 * A path in the Paths panel, in label millimetres. The Work Path is the
 * temporary one the Pen draws into when no path is chosen; saving it turns
 * it into an ordinary, named path.
 */
export interface DesignPath {
  id: string;
  name: string;
  /** The Work Path. At most one per design. */
  work?: boolean;
  path: VectorPath;
  /** Set on a path that is a dieline (see lib/dieline): where the label is cut, not artwork. Never on the Work Path. */
  dieline?: Dieline;
}

/**
 * A dieline: a path the finisher cuts (or creases, or perforates) along.
 * It is no part of the artwork — never drawn into the label's picture — and
 * travels as a stroke in a spot colour of its own, by whose name the press
 * or the cutter knows it ("CutContour"), overprinting what is beneath.
 */
export interface Dieline {
  /** The separation's name, exactly as the press or cutter expects it: "CutContour", "Dieline", "KissCut"… */
  name: string;
  /** How it shows on screen and in a proof (#rrggbb): the spot colour's stand-in, not an ink. */
  color: string;
  /** The line's weight, mm. */
  width: number;
  /** Overprints the artwork rather than knocking it out. Optional: unset means it overprints, as a dieline should. */
  overprint?: boolean;
  /** How far the artwork should run past the cut, mm. Optional: unset means no bleed. */
  bleed?: number;
}

/**
 * A layer's vector mask. The path is in FRACTIONS of the layer's mask frame
 * (the element box; an image's full, uncropped frame), so it scales with the
 * layer. Inside the path the layer shows; outside it is hidden.
 */
export interface VectorMask {
  path: VectorPath;
  enabled: boolean;
}

/**
 * An alpha channel in the Channels panel: a saved selection. An opaque
 * greyscale PNG stretched over the whole label — white is selected, black
 * is not, greys are partly selected — so it can be painted on like a mask
 * and loaded as a selection again later.
 */
export interface AlphaChannel {
  id: string;
  name: string;
  /** data:image/png;base64,… — opaque greyscale. */
  src: string;
  pxWidth: number;
  pxHeight: number;
  /**
   * The Quick Mask: the selection, taken into a channel to be painted, until
   * the mode is left and it becomes the selection again. A design has at
   * most one, and is in Quick Mask mode for as long as it has it.
   */
  quick?: true;
}

/** What an animation frame remembers of one layer. */
export interface FrameLayer {
  /** mm, as `ElementBase.x` / `y`. */
  x: number;
  y: number;
  visible: boolean;
}

/* ---------------------------------------------------------------------------
 * Motion: a design animated over time (Motion mode)
 * ------------------------------------------------------------------------ */

/** What of a layer can change over time. */
export type MotionProp = "position" | "size" | "rotation" | "opacity";

/** How a value travels from one keyframe to the next. "hold" stays put until the next one. */
export type MotionEase = "linear" | "easeIn" | "easeOut" | "easeInOut" | "hold";

export interface MotionKeyframe {
  id: string;
  /** When, ms from the start. */
  t: number;
  /** position: [x, y] mm · size: [width, height] mm · rotation: [degrees] · opacity: [percent]. */
  v: number[];
  /** The way to the next keyframe. Unset: linear. */
  ease?: MotionEase;
}

/** One layer's part in the motion. */
export interface MotionTrack {
  /** The layer shows from here… (ms; unset: the start) */
  in?: number;
  /** …up to here (ms; unset: the end). */
  out?: number;
  /** Keyframes of each animated property, in time order. A property with none is not animated: the layer's own value holds. */
  props?: Partial<Record<MotionProp, MotionKeyframe[]>>;
}

/**
 * A design's motion: how long it runs, how many frames a second, and each
 * layer's clip and keyframes (by layer id). The layers themselves hold the
 * values of everything that is not animated.
 */
export interface DesignMotion {
  /** ms */
  duration: number;
  fps: number;
  /** Play round and round in the preview (and in an exported GIF). Unset: on. */
  loop?: boolean;
  tracks: Record<string, MotionTrack>;
}

/**
 * One frame of a frame animation (Timeline panel): a snapshot of which
 * layers show and where they sit, by layer id — nothing else about a layer
 * is per frame. A layer the frame has no entry for (made after the frame
 * was) is left as it stands.
 */
export interface AnimationFrame {
  id: string;
  /** How long the frame shows, ms. */
  delay: number;
  layers: Record<string, FrameLayer>;
  /** Group id → shown. Optional: unset means the design has no groups. */
  groups?: Record<string, boolean>;
}

/**
 * A frame animation. The frame named by `current` is the one the layers
 * show now: its stored snapshot is only as fresh as the last time it was
 * left, and the layers themselves are the truth (see lib/animation/frames.ts).
 */
export interface FrameAnimation {
  frames: AnimationFrame[];
  /** The id of the frame being edited. */
  current: string;
  /** How many times it plays; 0 is forever. */
  loop: number;
}

/** Warp presets, as in Photoshop's Warp Style menu. "custom" is hand-edited. */
export type WarpStyle =
  | "custom"
  | "arc"
  | "arcLower"
  | "arcUpper"
  | "arch"
  | "bulge"
  | "flag"
  | "wave"
  | "fish"
  | "rise"
  | "inflate"
  | "squeeze"
  | "twist";

/**
 * A warp: a bicubic Bézier patch laid over the layer's box. `grid` holds its
 * 16 control points, row by row from the top-left, as [x, y] pairs in
 * fractions of the box (32 numbers). The flat grid is i/3, j/3.
 */
export interface Warp {
  style: WarpStyle;
  /** -100…100, how strongly a preset style bends. Ignored for "custom". */
  bend: number;
  grid: number[];
  /**
   * Horizontal distortion of a preset style, -100…100: one side of the layer
   * taller, the other shorter, as if it leaned away. Optional: unset is none.
   */
  horizontal?: number;
  /** Vertical distortion of a preset style, -100…100: the top or the bottom wider. Optional: unset is none. */
  vertical?: number;
  /** A preset style applied down the layer instead of across it. Optional: unset is across. */
  axis?: "vertical";
  /**
   * The box's width ÷ height the grid was made for, on a preset whose shape
   * depends on it (an arc is part of a circle whatever the box). When the box
   * changes — the words got longer — the grid is made again for the new one.
   * Optional: unset on custom warps and on warps from before this was kept,
   * which stay exactly as they were drawn.
   */
  aspect?: number;
}

/* -------------------------------------------------------------------------
 * Blending options and layer styles
 * ---------------------------------------------------------------------- */

/**
 * Photoshop's blend modes that a browser can composite against the layers
 * underneath. "dissolve" is drawn by the layer-style filter; the rest map
 * onto CSS `mix-blend-mode` ("plus-lighter" is Linear Dodge (Add)).
 */
export type BlendMode =
  | "normal"
  | "dissolve"
  | "darken"
  | "multiply"
  | "color-burn"
  | "lighten"
  | "screen"
  | "color-dodge"
  | "plus-lighter"
  | "overlay"
  | "soft-light"
  | "hard-light"
  | "difference"
  | "exclusion"
  | "hue"
  | "saturation"
  | "color"
  | "luminosity";

/** One colour stop of a gradient. */
export interface GradientStop {
  /** 0–1 along the gradient */
  offset: number;
  /** #rrggbb */
  color: string;
  /** 0–100, percent. Optional: unset means opaque. */
  opacity?: number;
}

export interface Gradient {
  stops: GradientStop[];
}

export type GradientStyle = "linear" | "radial" | "angle" | "reflected" | "diamond";

/**
 * Where a gradient was dragged: from (x1, y1) to (x2, y2), each a fraction
 * of the layer's box (0 is its left/top edge, 1 its right/bottom; a drag may
 * start or end outside it). A linear gradient runs from the first point to
 * the second; the other styles are centred on the first and reach the second.
 */
export interface GradientLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type PatternKind = "checker" | "stripes" | "diagonal" | "dots" | "grid" | "crosshatch" | "waves" | "triangles";

export interface PatternSpec {
  kind: PatternKind;
  /** #rrggbb */
  foreground: string;
  /** #rrggbb, or "none" for a transparent ground */
  background: string;
  /** mm — size of one tile */
  scale: number;
  /** degrees */
  angle: number;
}

/** What drop shadow and inner shadow share. */
export interface ShadowStyle {
  enabled: boolean;
  color: string;
  /** 0–100 */
  opacity: number;
  blendMode: BlendMode;
  /** degrees — the direction the light comes from, as in Photoshop */
  angle: number;
  /** mm */
  distance: number;
  /** 0–100 — spread (drop) or choke (inner) */
  spread: number;
  /** mm — blur size */
  size: number;
}

export interface GlowStyle {
  enabled: boolean;
  color: string;
  opacity: number;
  blendMode: BlendMode;
  /** 0–100 — spread (outer) or choke (inner) */
  spread: number;
  /** mm */
  size: number;
}

/** What the inner effects share: the falloff's contour and its grain. */
export interface InnerEffectQuality {
  /** Remaps the effect's falloff, from its outer edge to its inner one. */
  contour: ContourKind;
  /** Smooth the hard edges a stepped contour makes. */
  antiAliased: boolean;
  /** 0–100 percent — random grain through the effect. */
  noise: number;
}

export interface InnerShadowStyle extends ShadowStyle, InnerEffectQuality {
  /** Take the angle from the design's global light instead of `angle`. */
  useGlobalLight: boolean;
}

export interface DropShadowStyle extends InnerShadowStyle {
  /**
   * The layer hides the shadow behind it, even where its fill is faded or
   * see-through (Photoshop's "Layer Knocks Out Drop Shadow").
   */
  layerKnocksOut: boolean;
}

/** Softer blurs the edge; Precise follows it exactly, corners and all. */
export type GlowTechnique = "softer" | "precise";

/** What a glow is painted with: one colour, or a gradient across its falloff. */
export type GlowFill = "color" | "gradient";

/** An outer glow: a halo around the layer, beneath it. */
export interface OuterGlowStyle extends GlowStyle, InnerEffectQuality {
  technique: GlowTechnique;
  /** Paint with `color`, or with `gradient`. Optional: older saves predate it. */
  fill: GlowFill;
  /**
   * Used when `fill` is "gradient": its left end is where the glow is
   * strongest, its right end where it has faded.
   */
  gradient: Gradient;
  /** 1–100 percent — how much of the glow's falloff the contour spans (50 = as drawn). */
  range: number;
  /** 0–100 percent — scatters the gradient's colours and opacity through the glow. */
  jitter: number;
}

export interface InnerGlowStyle extends OuterGlowStyle {
  /** Glow in from the edges, or out from the centre. */
  source: "edge" | "center";
}

export type BevelKind = "inner" | "outer" | "emboss" | "pillow";

/** The preset gloss contours of Bevel & Emboss — Photoshop's first twelve. */
export type ContourKind =
  | "linear"
  | "cone"
  | "coneInverted"
  | "coveDeep"
  | "coveShallow"
  | "gaussian"
  | "halfRound"
  | "ring"
  | "ringDouble"
  | "rollingSlope"
  | "roundedSteps"
  | "sawtooth";

/** The design-wide light that styles set to "Use Global Light" share. */
export interface GlobalLight {
  /** degrees, counter-clockwise from the right, as in Photoshop */
  angle: number;
  /** degrees above the surface, 0–90 */
  altitude: number;
}

export interface BevelStyle {
  enabled: boolean;
  style: BevelKind;
  /** 1–1000 percent */
  depth: number;
  direction: "up" | "down";
  /** mm (the editor shows it in pixels, 96 to the inch) */
  size: number;
  /** mm (shown in pixels) */
  soften: number;
  /** degrees — used when `useGlobalLight` is off */
  angle: number;
  /** degrees, 0–90 — used when `useGlobalLight` is off */
  altitude: number;
  /** Take angle and altitude from the design's global light instead. */
  useGlobalLight: boolean;
  /** Remaps the lighting from dark to light before it is coloured. */
  glossContour: ContourKind;
  /** Smooth the hard edges a stepped contour makes. */
  antiAliased: boolean;
  /** 1–100 percent — how much of the light-to-dark range the contour spans. */
  range: number;
  highlightColor: string;
  highlightOpacity: number;
  highlightMode: BlendMode;
  shadowColor: string;
  shadowOpacity: number;
  shadowMode: BlendMode;
}

export interface SatinStyle {
  enabled: boolean;
  color: string;
  opacity: number;
  blendMode: BlendMode;
  angle: number;
  /** mm */
  distance: number;
  /** mm — how far the sheen is blurred */
  size: number;
  /** Remaps the sheen from its darkest to its brightest. */
  contour: ContourKind;
  /** Smooth the hard edges a stepped contour makes. */
  antiAliased: boolean;
  invert: boolean;
}

export interface ColorOverlayStyle {
  enabled: boolean;
  color: string;
  opacity: number;
  blendMode: BlendMode;
}

export interface GradientOverlayStyle {
  enabled: boolean;
  gradient: Gradient;
  style: GradientStyle;
  /** degrees, counter-clockwise from the right, as in Photoshop */
  angle: number;
  /** 10–150 percent */
  scale: number;
  reverse: boolean;
  opacity: number;
  blendMode: BlendMode;
  /**
   * Span the layer's own box (true), or the whole label (false), so
   * several layers can share one continuous gradient.
   */
  alignWithLayer: boolean;
  /** Add a trace of noise, hiding the bands a smooth gradient can show. */
  dither: boolean;
  /** -150…150 percent of the box — moves the gradient's centre. */
  offsetX: number;
  offsetY: number;
}

export interface PatternOverlayStyle {
  enabled: boolean;
  /** The tile, its colours and angle. Its `scale` is the tile's size at 100%. */
  pattern: PatternSpec;
  opacity: number;
  blendMode: BlendMode;
  /** 1–1000 percent of the tile's own size. */
  scale: number;
  /**
   * Anchor the pattern to the layer, so it moves with it (true), or to the
   * label's top-left corner, so it stays put as the layer moves (false).
   */
  linkWithLayer: boolean;
  /** mm — the pattern's shift from its origin. Snap to Origin sets both to 0. */
  offsetX: number;
  offsetY: number;
}

export type StrokePosition = "outside" | "inside" | "center";

/** What a stroke is painted with. */
export type StrokeFill = "color" | "gradient";

export interface StrokeStyle {
  enabled: boolean;
  /** mm */
  size: number;
  position: StrokePosition;
  /** 0–100 percent */
  opacity: number;
  blendMode: BlendMode;
  fill: StrokeFill;
  /** Used when `fill` is "color". */
  color: string;
  /** Used when `fill` is "gradient", like the gradient overlay's settings. */
  gradient: Gradient;
  style: Exclude<GradientStyle, "angle" | "diamond">;
  angle: number;
  /** 10–150 percent */
  scale: number;
  reverse: boolean;
}

/** One Blend If slider: where along 0–255 a pixel shows, fades or hides. */
export interface BlendIfRange {
  /** 0–255: fully hidden below [0], fading in until [1]. Apart = a split stop. */
  black: [number, number];
  /** 0–255: fading out from [0], fully hidden above [1]. Apart = a split stop. */
  white: [number, number];
}

/** The channel a Blend If range reads: grey (luminance) or one of R, G, B. */
export type BlendIfChannel = "gray" | "red" | "green" | "blue";

/** The two sliders of one Blend If channel. */
export interface BlendIfPair {
  /** "This Layer": the layer's own value decides where it shows. */
  layer?: BlendIfRange;
  /** "Underlying Layer": the value of what is beneath decides where it shows. */
  underlying?: BlendIfRange;
}

/**
 * "Blend If", per channel as in Photoshop: every channel keeps its own pair
 * of sliders and they all apply together.
 */
export type BlendIf = Partial<Record<BlendIfChannel, BlendIfPair>>;

/** Which colour channels the layer is allowed to change. */
export interface BlendChannels {
  r: boolean;
  g: boolean;
  b: boolean;
}

/**
 * Knockout: the layer's shape punches through the layers beneath it, so its
 * (usually faded) fill blends with what lies further down instead.
 * "shallow" stops below the layer's group; "deep" goes down to the paper.
 */
export type Knockout = "none" | "shallow" | "deep";

export interface LayerStyle {
  blendMode?: BlendMode;
  /** percent — fades the layer's pixels but not its effects. */
  fillOpacity?: number;
  /** Unset means all of R, G and B. */
  channels?: BlendChannels;
  /** Unset means "none". */
  knockout?: Knockout;
  blendIf?: BlendIf;
  dropShadow?: DropShadowStyle;
  innerShadow?: InnerShadowStyle;
  outerGlow?: OuterGlowStyle;
  innerGlow?: InnerGlowStyle;
  bevel?: BevelStyle;
  satin?: SatinStyle;
  colorOverlay?: ColorOverlayStyle;
  gradientOverlay?: GradientOverlayStyle;
  patternOverlay?: PatternOverlayStyle;
  /**
   * Any number of strokes, top first: the first is painted over the rest,
   * as in Photoshop's list. (Saves from before kept one, as `stroke`.)
   */
  strokes?: StrokeStyle[];
}

/* -------------------------------------------------------------------------
 * Fill and adjustment layers
 * ---------------------------------------------------------------------- */

/** [x, y] in 0–255. */
export type CurvePoint = [number, number];

export interface LevelsChannel {
  inBlack: number;
  inWhite: number;
  /** 0.1–9.99 */
  gamma: number;
  outBlack: number;
  outWhite: number;
}

/** Cyan–Red, Magenta–Green, Yellow–Blue, each -100…100. */
export type ColorBalanceTone = [number, number, number];

/** One row of the channel mixer: red, green, blue and constant, in percent. */
export type MixerRow = [number, number, number, number];

export type Adjustment =
  | { kind: "solidColor"; color: string }
  | {
      kind: "gradientFill";
      gradient: Gradient;
      style: GradientStyle;
      angle: number;
      /** 10–150 percent */
      scale: number;
      reverse: boolean;
      /**
       * Set once the gradient has been dragged out with the Gradient tool:
       * it then runs along this line, and `angle` and `scale` are not used.
       */
      line?: GradientLine;
    }
  | { kind: "patternFill"; pattern: PatternSpec }
  /**
   * A freeform gradient (see lib/freeform): colour points that blend into
   * one another, or a lattice of colour nodes pulled into shape. Both are
   * kept, so switching mode loses neither; `mode` says which one paints.
   */
  | { kind: "freeformGradient"; mode: FreeformMode; points: FreeformPoint[]; mesh: FreeformMesh }
  | { kind: "brightnessContrast"; brightness: number; contrast: number; legacy: boolean }
  | { kind: "levels"; rgb: LevelsChannel; red: LevelsChannel; green: LevelsChannel; blue: LevelsChannel }
  | { kind: "curves"; rgb: CurvePoint[]; red: CurvePoint[]; green: CurvePoint[]; blue: CurvePoint[] }
  | { kind: "exposure"; exposure: number; offset: number; gamma: number }
  | { kind: "vibrance"; vibrance: number; saturation: number }
  | {
      kind: "hueSaturation";
      /** Master hue/saturation/lightness. */
      hue: number;
      saturation: number;
      lightness: number;
      colorize: boolean;
      /** Per-colour-range edits (Reds, Yellows…), as Photoshop's range menu. */
      ranges?: Partial<Record<HueRange, HslShift>>;
    }
  | {
      kind: "colorBalance";
      shadows: ColorBalanceTone;
      midtones: ColorBalanceTone;
      highlights: ColorBalanceTone;
      preserveLuminosity: boolean;
    }
  | {
      kind: "blackWhite";
      reds: number;
      yellows: number;
      greens: number;
      cyans: number;
      blues: number;
      magentas: number;
      tint: boolean;
      tintColor: string;
    }
  | { kind: "photoFilter"; color: string; density: number; preserveLuminosity: boolean }
  | { kind: "channelMixer"; red: MixerRow; green: MixerRow; blue: MixerRow; monochrome: boolean }
  | {
      kind: "colorLookup";
      /** A built-in look, or "custom" for a loaded .cube file. */
      look: string;
      strength: number;
      custom?: CustomLook;
    }
  | { kind: "invert" }
  | { kind: "posterize"; levels: number }
  | { kind: "threshold"; level: number }
  | { kind: "gradientMap"; gradient: Gradient; reverse: boolean }
  | {
      kind: "selectiveColor";
      /** Which range is shown in the editor. All ranges are stored. */
      ranges: Record<SelectiveRange, [number, number, number, number]>;
      relative: boolean;
    }
  | {
      kind: "shadowsHighlights";
      /** 0–100 amounts. */
      shadows: number;
      highlights: number;
      /** Tonal width, 1–100: how far into the midtones each reaches. */
      shadowTone?: number;
      highlightTone?: number;
      /** mm — how large an area decides whether a pixel is in shadow. */
      shadowRadius?: number;
      highlightRadius?: number;
      /** -100…100 — saturation in the corrected areas. */
      colorCorrection?: number;
      midtoneContrast: number;
    }
  | { kind: "desaturate" }
  | {
      kind: "replaceColor";
      /** The colour to find. */
      color: string;
      /** 0–200, Photoshop's Fuzziness. */
      fuzziness: number;
      hue: number;
      saturation: number;
      lightness: number;
    }
  | {
      kind: "equalize";
      /** The redistribution curve, 0–255 in → out (sampled at 64 points). */
      lut: number[];
    }
  | {
      kind: "hdrToning";
      /** Local contrast strength, 0–100 (Photoshop's Strength / Detail). */
      detail: number;
      /** mm — the size of detail lifted. */
      radius: number;
      /** -5…5 stops. */
      exposure: number;
      /** 0.1–2. */
      gamma: number;
      shadow: number;
      highlight: number;
      vibrance: number;
      saturation: number;
    };

export type HueRange = "reds" | "yellows" | "greens" | "cyans" | "blues" | "magentas";

export interface HslShift {
  hue: number;
  saturation: number;
  lightness: number;
}

/**
 * A colour look loaded from a .cube file, reduced to what SVG filters can
 * apply exactly: a 3×4 colour matrix followed by a curve per channel,
 * least-squares fitted to the file's lookup table.
 */
export interface CustomLook {
  name: string;
  /** Row-major 3×4: [r g b offset] for each output channel. */
  matrix: number[];
  /** Output curves, 0–1, 33 samples each. */
  curves: [number[], number[], number[]];
}

export type AdjustmentKind = Adjustment["kind"];

/** Points: colours dropped anywhere, blended by distance. Mesh: a lattice of colour nodes, pulled around. */
export type FreeformMode = "points" | "mesh";

/** One colour point of a freeform gradient. */
export interface FreeformPoint {
  id: string;
  /** Where it is, in fractions of the layer's box, so it moves and scales with the layer. */
  x: number;
  y: number;
  /** #rrggbb. */
  color: string;
  /** How far its colour reaches, as a fraction of the box's diagonal. */
  spread: number;
}

/** A node of a freeform gradient's mesh. */
export interface FreeformNode {
  /** Fractions of the layer's box. */
  x: number;
  y: number;
  /** #rrggbb. */
  color: string;
}

/** A lattice of `columns` × `rows` cells: (columns + 1) × (rows + 1) nodes, row by row from the top-left. */
export interface FreeformMesh {
  columns: number;
  rows: number;
  nodes: FreeformNode[];
}

export type SelectiveRange =
  | "reds"
  | "yellows"
  | "greens"
  | "cyans"
  | "blues"
  | "magentas"
  | "whites"
  | "neutrals"
  | "blacks";

/**
 * A non-destructive layer mask, as in Photoshop: white reveals the layer,
 * black hides it, greys are partly see-through. It is a greyscale PNG
 * stretched over the layer — over an image's full, uncropped frame, so
 * re-cropping never shifts it, and over the element box for everything else.
 */
export interface LayerMask {
  /** data:image/png;base64,… — opaque greyscale, used as a luminance mask. */
  src: string;
  pxWidth: number;
  pxHeight: number;
  /** Off shows the whole layer but keeps the mask for later. */
  enabled: boolean;
}

/** What made a generated layer. Lets it be regenerated after a reload. */
export type GenerativeKind =
  | "fill"
  | "replace"
  | "remove"
  | "expand"
  | "generate"
  | "similar"
  | "edit";

export interface GenerativeInfo {
  kind: GenerativeKind;
  /** The prompt or instruction, "" for prompt-free removal. */
  prompt: string;
  /** Model id on the local AI server. */
  model?: string;
  seed?: number;
}

/**
 * A folder in the Layers panel. Layers point at their group with `groupId`,
 * and groups can nest through `parentId`. The elements array stays flat, so
 * stacking order is still simply array order — a group's members are kept
 * contiguous in it.
 */
export interface LayerGroup {
  id: string;
  name: string;
  visible: boolean;
  /** Folded closed in the Layers panel. */
  collapsed: boolean;
  parentId?: string;
  /** Colour label shown in the Layers panel. Optional: unset means none. */
  colorTag?: LayerColorTag;
  /** Set on an auto layout frame: how it arranges its children. Optional: unset means an ordinary group. */
  layout?: AutoLayout;
  /** This group's own place in the frame it sits in, when its parent is one. */
  layoutItem?: LayoutItem;
}

/** The styles a type layer is set in (see `TextStyles`). Optional: unset means none. */
export interface StyledType {
  paragraphStyle?: string;
  characterStyle?: string;
}

export interface TextElement extends ElementBase, StyledType {
  type: "text";
  text: string;
  typography: Typography;
  /**
   * "point": placed with a click, as in Photoshop — the text never wraps and
   * the box simply follows it. Unset is paragraph text: it wraps inside the
   * box, which can be resized at any time.
   */
  textMode?: "point";
  /**
   * Type on a path: the text runs along this path instead of filling a box.
   * Optional: unset means ordinary point or paragraph text.
   */
  textPath?: TextPath;
}

/**
 * The path a type layer runs along. Like a shape layer's outline it belongs
 * to the layer and is stored in FRACTIONS of the layer's box, so it moves,
 * scales and rotates with the layer; the path tools edit it in place and the
 * type reflows. Only the first component that has a segment carries type.
 */
export interface TextPath {
  path: VectorPath;
  /**
   * Where along the path the type is anchored, 0–100 percent of its length.
   * Left-aligned type starts there, centred type is centred on it and
   * right-aligned type ends there. Optional: unset means the alignment's own
   * end of the path (0, 50 or 100).
   */
  offset?: number;
  /** Run the type the other way along the path, on its other side. */
  flip?: boolean;
}

/** The serial number that increments once per printed label. */
export interface NumberElement extends ElementBase, StyledType {
  type: "number";
  prefix: string;
  suffix: string;
  /** left-pad the number with zeros to this many digits */
  padTo: number;
  typography: Typography;
}

export type ImageFit = "contain" | "cover" | "fill";

/**
 * A non-destructive crop. Each inset is a FRACTION (0–1) of the uncropped
 * image frame, so the crop survives resizing: the element box is always the
 * visible (cropped) region and the full frame is derived from it.
 */
export interface ImageCrop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type EffectKind =
  | "brightness"
  | "contrast"
  | "saturation"
  | "hue"
  | "grayscale"
  | "sepia"
  | "invert"
  | "blur"
  | "dropShadow"
  | "glow";

/**
 * One non-destructive effect in a layer's effect stack. Effects show in the
 * Layers panel under their layer and can be switched off, duplicated or
 * deleted individually. They render, in order, as a CSS filter.
 */
export interface LayerEffect {
  id: string;
  kind: EffectKind;
  enabled: boolean;
  /** The effect's main amount; units depend on the kind (see lib/effects). */
  amount: number;
  /** Shadow and glow only: mm offsets, mm blur radius and a colour. */
  offsetX?: number;
  offsetY?: number;
  radius?: number;
  color?: string;
}

export interface ImageElement extends ElementBase {
  type: "image";
  /** a path under /public, an http(s) URL, or a data: URL from an upload */
  src: string;
  fit: ImageFit;
  /** Optional: older saves predate cropping. */
  crop?: ImageCrop;
  /** Optional: older saves predate image editing. */
  effects?: LayerEffect[];
  /** Set on layers produced by the AI tools. */
  generative?: GenerativeInfo;
}

export type ShapeKind =
  | "rectangle"
  | "ellipse"
  | "triangle"
  | "polygon"
  | "star"
  | "line"
  | "arrow"
  | "heart"
  | "speech"
  | "burst"
  | "cross"
  | "check"
  | "drop"
  /** A free-form vector shape drawn with the Pen tools; its outline is `path`. */
  | "path";

export interface ShapeElement extends ElementBase {
  type: "shape";
  /** Optional: older saves are all rectangles. */
  shape?: ShapeKind;
  /** Polygon sides / star points. */
  sides?: number;
  /** Star and burst: inner radius as a percentage of the outer. */
  innerRadius?: number;
  /** A CSS colour, or "none" for no fill (the stroke still shows). */
  fill: string;
  border: Border;
  /** `shape: "path"` only: the outline, in FRACTIONS of the box, so it scales with the layer. */
  path?: VectorPath;
}

/**
 * A pixel layer for the brush. The bitmap is a PNG data URL stretched over
 * the element box; `pxWidth`/`pxHeight` are its pixel size.
 */
export interface RasterElement extends ElementBase {
  type: "raster";
  /** data:image/png… or "" for a fresh, empty layer. */
  src: string;
  pxWidth: number;
  pxHeight: number;
  effects?: LayerEffect[];
}

/**
 * A fill layer (solid colour, gradient, pattern) or an adjustment layer.
 * Fill layers paint their box like any other layer. Adjustment layers
 * paint nothing themselves: they change the look of every visible layer
 * beneath them — or only the one directly beneath, when `clip` is set
 * (Photoshop's "clip to layer below"). Their mask, opacity and blend mode
 * decide where and how strongly the adjustment applies.
 */
export interface AdjustmentElement extends ElementBase {
  type: "adjustment";
  adjustment: Adjustment;
  /** Affect only the layer directly below. */
  clip?: boolean;
}

export type BarcodeSymbology = "qr" | "code128" | "ean13";

/**
 * What a barcode layer's value is tied to. A tied code is worked out again
 * for every label drawn, so it always says what that label prints.
 */
export type BarcodeSource =
  /** A text or serial-number layer of the same design: whatever it prints. */
  | { kind: "layer"; id: string }
  /** The run's serial number itself, formatted like a serial-number layer. */
  | { kind: "serial"; prefix: string; suffix: string; padTo: number };

/**
 * A barcode or QR code, drawn as vectors from its value so it prints at the
 * printer's own resolution. The box is the whole symbol, quiet zone included.
 */
export interface BarcodeElement extends ElementBase {
  type: "barcode";
  symbology: BarcodeSymbology;
  /** The typed value: what the code says unless `valueFrom` ties it to something. Kept while tied, to come back to. */
  value: string;
  /** Optional: unset means the typed `value`. */
  valueFrom?: BarcodeSource;
  /** The clear margin on each side of the code, in modules (the width of its narrowest bar). */
  quietZone: number;
  /** QR Code: how much damage it survives. Optional: unset means "M". */
  errorLevel?: "L" | "M" | "Q" | "H";
  /** Code 128 and EAN-13: print the value under the bars. Optional: unset means shown. */
  showText?: boolean;
}

export type LabelElement =
  | TextElement
  | NumberElement
  | ImageElement
  | ShapeElement
  | RasterElement
  | AdjustmentElement
  | SmartObjectElement
  | BarcodeElement;

export type ElementType = LabelElement["type"];

/* -------------------------------------------------------------------------
 * Smart objects and smart filters
 * ---------------------------------------------------------------------- */

export type NoiseDistribution = "uniform" | "gaussian";

export type RadialBlurMethod = "spin" | "zoom";
export type RadialBlurQuality = "draft" | "good" | "best";
export type SmartBlurQuality = "low" | "medium" | "high";
export type SmartBlurMode = "normal" | "edgeOnly" | "overlayEdge";
/** Lens Blur's depth map: none (even blur) or the layer's transparency. */
export type LensBlurDepthSource = "none" | "transparency";
/** The kernels Shape Blur offers. */
export type ShapeBlurShape =
  | "circle"
  | "ring"
  | "square"
  | "frame"
  | "diamond"
  | "triangle"
  | "hexagon"
  | "star"
  | "burst"
  | "cross"
  | "heart"
  | "crescent";

/* ---------- Filter ▸ Blur Gallery ---------- */

/** The five blurs of the Blur Gallery. */
export type BlurGalleryTool = "field" | "iris" | "tiltShift" | "path" | "spin";

/**
 * Geometry in the Blur Gallery is tied to the layer, so it follows any
 * transform: positions are 0–1 across and down the layer's box; sizes
 * (radii, distances) are fractions of the box's longer side. Blur
 * strengths are document pixels, like every other blur's radius.
 */
export interface GalleryPoint {
  x: number;
  y: number;
}

/** Field Blur: a pin that sets the blur at its point; between pins the blur blends smoothly. */
export interface FieldBlurPin extends GalleryPoint {
  id: string;
  /** 0–500 px */
  blur: number;
}

/** Iris Blur: sharp inside an ellipse (or rounded rectangle), blurring towards and past its edge. */
export interface IrisBlurPin extends GalleryPoint {
  id: string;
  /** 0–500 px, outside the ellipse. */
  blur: number;
  /** Semi-axes, as fractions of the layer's longer side. */
  rx: number;
  ry: number;
  /** Degrees, anticlockwise. */
  rotation: number;
  /** 0 (ellipse) – 100 (rectangle). */
  roundness: number;
  /** 0–100 %: how much of the ellipse, from its edge inwards, the transition takes. */
  feather: number;
  /** 0–100 %: how sharp the centre stays. */
  focus: number;
}

/** Tilt-Shift: a sharp band through the pin, blurring away from it on both sides. */
export interface TiltShiftPin extends GalleryPoint {
  id: string;
  /** 0–500 px */
  blur: number;
  /** Degrees, anticlockwise from horizontal. */
  angle: number;
  /** Half the sharp band (the solid lines), as a fraction of the longer side. */
  focus: number;
  /** The fade past it (to the dashed lines), as a fraction of the longer side. */
  feather: number;
  /** −100…100 %: stretches the blur along (+, outwards) or across (−) the line from the pin. */
  distortion: number;
  /** Distort on both sides, not just below the band. */
  symmetric: boolean;
}

/** Path Blur: motion that follows a drawn path. */
export interface PathBlurPath {
  id: string;
  /** Two or more points; a smooth curve passes through them. The arrow points from first to last. */
  points: GalleryPoint[];
  /** End Point Speed at the first and last point: 0–1000 px of motion (at Speed 100 %). */
  startSpeed: number;
  endSpeed: number;
}

/** Spin Blur: what is inside an ellipse turns about its centre. */
export interface SpinBlurPin extends GalleryPoint {
  id: string;
  rx: number;
  ry: number;
  /** Degrees, anticlockwise. */
  rotation: number;
  /** Blur Angle: 0–360°. */
  angle: number;
  /** 0–100 %: the fade at the rim. */
  feather: number;
}

export type BlurGalleryNoiseType = "uniform" | "gaussian" | "grain";

export interface BlurGallerySettings {
  kind: "blurGallery";
  /** The checkbox beside each blur in Blur Tools. */
  enabled: Record<BlurGalleryTool, boolean>;
  field: FieldBlurPin[];
  iris: IrisBlurPin[];
  tiltShift: TiltShiftPin[];
  paths: PathBlurPath[];
  spin: SpinBlurPin[];
  /** Path Blur's own settings, shared by every path. */
  path: {
    /** 0–500 % */
    speed: number;
    /** 0–100 %: the trail fades out. */
    taper: number;
    /** Blur both ways from each pixel, not only behind it. */
    centered: boolean;
    /** Rear Sync Flash: a sharp copy where the motion ends. */
    flash: "basic" | "rearSync";
  };
  /** Effects — Field, Iris and Tilt-Shift. */
  effects: {
    /** Light Bokeh, 0–100 %. */
    bokeh: number;
    /** Bokeh Color, 0–100 %. */
    bokehColor: number;
    /** Light Range, 0–255 levels. */
    lightLow: number;
    lightHigh: number;
  };
  /** Motion Effects — Path and Spin. */
  motion: {
    /** 0–100 % */
    strobeStrength: number;
    /** 1–100 */
    strobeFlashes: number;
    /** 0–360° */
    strobeDuration: number;
  };
  /** Noise put back into the blurred areas, to match the grain of the sharp ones. */
  noise: {
    type: BlurGalleryNoiseType;
    /** 0–100 % */
    amount: number;
    size: number;
    roughness: number;
    color: number;
    highlights: number;
  };
  /** More levels and samples: smoother, slower. */
  highQuality: boolean;
  /** The noise pattern, fixed per filter. */
  seed: number;
}

/* ---------- Filter ▸ Camera Raw Filter ---------- */

/**
 * Geometry in Camera Raw, as in the Blur Gallery, is tied to the layer:
 * positions are 0–1 across and down the layer's box (after Geometry has
 * been applied — everything placed on the picture is placed on the
 * corrected picture), sizes are fractions of the box's longer side.
 */

/** The eight colour bands of Color Mixer and B&W Mix. */
export type CameraRawHue = "red" | "orange" | "yellow" | "green" | "aqua" | "blue" | "purple" | "magenta";

export type CameraRawBands = Record<CameraRawHue, number>;

/** A point on a tone curve: input → output, both 0–255. */
export interface CameraRawCurvePoint {
  x: number;
  y: number;
}

export interface CameraRawToneCurve {
  /** Parametric: −100…100 each. */
  parametric: {
    highlights: number;
    lights: number;
    darks: number;
    shadows: number;
    /** The three region dividers, 0–100, ascending (default 25, 50, 75). */
    splits: [number, number, number];
  };
  /** Point curves (identity = [{0,0},{255,255}]). */
  rgb: CameraRawCurvePoint[];
  red: CameraRawCurvePoint[];
  green: CameraRawCurvePoint[];
  blue: CameraRawCurvePoint[];
  /** 0–100 (default 100): how much saturation the curve's contrast is allowed to add. */
  refineSaturation: number;
}

/** Hue / saturation / luminance of one Color Grading wheel. */
export interface CameraRawGradeWheel {
  /** 0–359° */
  hue: number;
  /** 0–100 */
  saturation: number;
  /** −100…100 */
  luminance: number;
}

/** A colour sampled for Point Color, and what to do to colours like it. */
export interface CameraRawPointColor {
  id: string;
  /** The sampled colour, 0–255. */
  r: number;
  g: number;
  b: number;
  /** Shifts: hue −100…100, saturation −100…100, luminance −100…100. */
  hueShift: number;
  satShift: number;
  lumShift: number;
  /** −100…100: how much the hue shift varies with how far a colour is from the sample. */
  variance: number;
  /** How far round the sample it reaches: 0–100 each (Range ▸ Hue / Saturation / Luminance). */
  hueRange: number;
  satRange: number;
  lumRange: number;
}

/** The sliders a mask (or its Amount) applies — Camera Raw's local adjustments. All 0 = no change. */
export interface CameraRawLocal {
  /** −100…100 */
  temperature: number;
  tint: number;
  /** −4…4 stops */
  exposure: number;
  /** −100…100 each */
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  texture: number;
  clarity: number;
  dehaze: number;
  /** −180…180° (Hue), −100…100 (the rest). */
  hue: number;
  saturation: number;
  sharpness: number;
  noise: number;
  moire: number;
  defringe: number;
  /** The Color swatch: tints the masked area. Saturation 0 = none. */
  color: { hue: number; saturation: number };
}

export type CameraRawMaskMode = "add" | "subtract" | "intersect";

/** A brush stroke in a Brush mask. */
export interface CameraRawBrushStroke {
  points: GalleryPoint[];
  /** Radius, as a fraction of the longer side. */
  size: number;
  /** 0–100 */
  feather: number;
  flow: number;
  density: number;
  /** The eraser (Alt): takes away from the mask. */
  erase: boolean;
}

/** An AI or sampled raster: 8-bit coverage over the layer box, stored as base64 bytes (row-major, one byte per pixel). */
export interface CameraRawRaster {
  width: number;
  height: number;
  data: string;
}

export type CameraRawMaskComponent =
  | { id: string; kind: "brush"; mode: CameraRawMaskMode; invert: boolean; strokes: CameraRawBrushStroke[] }
  | {
      id: string;
      kind: "linear";
      mode: CameraRawMaskMode;
      invert: boolean;
      /** Full effect at the start line, none at the end line. */
      x0: number;
      y0: number;
      x1: number;
      y1: number;
    }
  | {
      id: string;
      kind: "radial";
      mode: CameraRawMaskMode;
      /** Off: the effect is outside the ellipse (Camera Raw's default for a radial is inside — invert false = inside). */
      invert: boolean;
      x: number;
      y: number;
      rx: number;
      ry: number;
      /** Degrees, anticlockwise. */
      rotation: number;
      /** 0–100 */
      feather: number;
    }
  | {
      id: string;
      kind: "color";
      mode: CameraRawMaskMode;
      invert: boolean;
      /** Up to five sampled colours, 0–255. */
      samples: { r: number; g: number; b: number }[];
      /** Refine, 0–100: how wide a range of colours counts. */
      refine: number;
    }
  | {
      id: string;
      kind: "luminance";
      mode: CameraRawMaskMode;
      invert: boolean;
      /** Selected range, 0–100 each, low ≤ high. */
      low: number;
      high: number;
      /** Falloff below and above the range, 0–100. */
      lowFeather: number;
      highFeather: number;
    }
  | {
      id: string;
      /** AI masks: found by the AI server, kept as a raster. */
      kind: "subject" | "sky" | "background" | "people" | "objects";
      mode: CameraRawMaskMode;
      invert: boolean;
      raster: CameraRawRaster;
    };

export type CameraRawMaskKind = CameraRawMaskComponent["kind"];

export interface CameraRawMask {
  id: string;
  name: string;
  /** The eye in the Masks panel. */
  visible: boolean;
  /** 0–200 %: scales every slider of the mask (Amount). */
  amount: number;
  /** Invert the whole mask. */
  invert: boolean;
  components: CameraRawMaskComponent[];
  adjust: CameraRawLocal;
}

/** Healing / Remove: one spot, or a brushed stroke, and where it takes its pixels from. */
export interface CameraRawHealSpot {
  id: string;
  /** Remove picks its source itself and blends it in; Heal matches the texture to the surroundings; Clone copies as is. */
  mode: "remove" | "heal" | "clone";
  /** One point = a round spot; more = a brushed stroke. */
  points: GalleryPoint[];
  /** Radius, as a fraction of the longer side. */
  size: number;
  /** 0–100 */
  feather: number;
  opacity: number;
  /** Where the source sits relative to the spot, in layer-box fractions. */
  dx: number;
  dy: number;
}

/** Red Eye: one eye. */
export interface CameraRawEye {
  id: string;
  type: "red" | "pet";
  x: number;
  y: number;
  rx: number;
  ry: number;
  /** 0–100 */
  pupilSize: number;
  darken: number;
  /** Pet Eye: add a catchlight. */
  catchlight: boolean;
}

export type CameraRawUpright = "off" | "auto" | "level" | "vertical" | "full" | "guided";

export type CameraRawBokeh = "circle" | "bubble" | "blade" | "ring" | "catEye";

export interface CameraRawSettings {
  kind: "cameraRaw";
  /** The profile (see CAMERA_RAW_PROFILES) and its Amount, 0–200 % (100 = as designed). */
  profile: { id: string; amount: number };
  /** Color or Black & White. */
  treatment: "color" | "bw";
  /** Basic ▸ White Balance, Light, Color and Presence. */
  basic: {
    whiteBalance: "asShot" | "auto" | "custom";
    /** −100…100 each (non-raw images). */
    temperature: number;
    tint: number;
    /** −5…5 stops */
    exposure: number;
    /** −100…100 each */
    contrast: number;
    highlights: number;
    shadows: number;
    whites: number;
    blacks: number;
    texture: number;
    clarity: number;
    dehaze: number;
    vibrance: number;
    saturation: number;
  };
  curve: CameraRawToneCurve;
  /** Color Mixer: HSL by band (−100…100), or Color (one band at a time — same numbers, another view). */
  mixer: {
    mode: "hsl" | "color";
    hue: CameraRawBands;
    saturation: CameraRawBands;
    luminance: CameraRawBands;
    /** B&W Mix (Black & White treatment): −100…100 per band — how light each colour turns. */
    bw: CameraRawBands;
  };
  pointColor: CameraRawPointColor[];
  grading: {
    shadows: CameraRawGradeWheel;
    midtones: CameraRawGradeWheel;
    highlights: CameraRawGradeWheel;
    global: CameraRawGradeWheel;
    /** 0–100 (50) */
    blending: number;
    /** −100…100 (0) */
    balance: number;
  };
  detail: {
    /** Amount 0–150, Radius 0.5–3 px, Detail 0–100, Masking 0–100. */
    sharpening: { amount: number; radius: number; detail: number; masking: number };
    /** Luminance 0–100, Detail 0–100 (50), Contrast 0–100 (0). */
    noise: { luminance: number; detail: number; contrast: number };
    /** Color 0–100, Detail 0–100 (50), Smoothness 0–100 (50). */
    color: { amount: number; detail: number; smoothness: number };
  };
  optics: {
    removeChromaticAberration: boolean;
    /** −100…100 (+ fixes barrel, − fixes pincushion). */
    distortion: number;
    /** Lens vignetting: Amount −100…100, Midpoint 0–100 (50). */
    vignette: { amount: number; midpoint: number };
    /** Defringe: Amount 0–20, Hue ranges 0–100 [lo, hi]. */
    defringe: { purpleAmount: number; purpleHue: [number, number]; greenAmount: number; greenHue: [number, number] };
  };
  geometry: {
    upright: CameraRawUpright;
    /** Guided Upright: up to four lines that should be straight up or level. */
    guides: { x0: number; y0: number; x1: number; y1: number }[];
    /**
     * The perspective Upright worked out (3×3, row-major, mapping output
     * 0–1 box coordinates to source ones), or null when off. Worked out
     * once when picked, so the full-size render matches the preview.
     */
    uprightMatrix: number[] | null;
    /** Manual transform: −100…100 except Rotate (−10…10°) and Scale (50–150 %). */
    vertical: number;
    horizontal: number;
    rotate: number;
    aspect: number;
    scale: number;
    offsetX: number;
    offsetY: number;
    /** Scale up so no empty edges show. */
    constrainCrop: boolean;
  };
  effects: {
    /** Grain: Amount 0–100, Size 0–100 (25), Roughness 0–100 (50). */
    grain: { amount: number; size: number; roughness: number };
    /** Post-crop vignetting. Amount −100…100; Midpoint 0–100 (50); Roundness −100…100 (0); Feather 0–100 (50); Highlights 0–100 (0). */
    vignette: {
      style: "highlightPriority" | "colorPriority" | "paintOverlay";
      amount: number;
      midpoint: number;
      roundness: number;
      feather: number;
      highlights: number;
    };
  };
  calibration: {
    /** −100…100 */
    shadowsTint: number;
    /** Primaries: hue and saturation, −100…100 each. */
    red: { hue: number; saturation: number };
    green: { hue: number; saturation: number };
    blue: { hue: number; saturation: number };
  };
  masks: CameraRawMask[];
  healing: CameraRawHealSpot[];
  redEye: CameraRawEye[];
  /** Lens Blur, on an estimated depth map. */
  lensBlur: {
    enabled: boolean;
    /** Blur Amount 0–100 */
    amount: number;
    bokeh: CameraRawBokeh;
    /** Boost 0–100: how much bright highlights bloom. */
    boost: number;
    /** Focal range, 0–100 of depth (0 = nearest), lo ≤ hi. */
    focalRange: [number, number];
    /** Where the focus was picked (sets focalRange from the depth there), or null. */
    focus: GalleryPoint | null;
    /** Depth: estimated from the picture, or from an AI subject mask (subject near). */
    depth: CameraRawRaster | null;
  };
  /** The grain pattern, fixed per filter. */
  seed: number;
}

/** Reduce Noise ▸ Advanced ▸ Per Channel: one colour channel's own settings. */
export interface ReduceNoiseChannel {
  /** 0–10 */
  strength: number;
  /** 0–100 % */
  preserveDetails: number;
}

/**
 * A filter's settings, as its Photoshop dialog sets them. Lengths (radius)
 * are in document pixels — 1/300 inch, the editor's print resolution.
 */
export type FilterSettings =
  | {
      kind: "addNoise";
      /** 0.1–400 % */
      amount: number;
      distribution: NoiseDistribution;
      monochromatic: boolean;
      /** The noise pattern. Fixed per filter so the grain doesn't change on every redraw. */
      seed: number;
    }
  | { kind: "despeckle" }
  | {
      kind: "dustScratches";
      /** 1–500 px */
      radius: number;
      /** 0–255 levels */
      threshold: number;
    }
  | {
      kind: "median";
      /** 1–500 px */
      radius: number;
    }
  | {
      kind: "reduceNoise";
      /**
       * Luminance noise: 0–10, in steps of 0.1 (shown as 0–100 %). Older
       * saves hold whole numbers, which mean the same.
       */
      strength: number;
      /** 0–100 % */
      preserveDetails: number;
      /** 0–100 % */
      reduceColorNoise: number;
      /** 0–100 % */
      sharpenDetails: number;
      removeJpegArtifact: boolean;
      /** Advanced ▸ Per Channel. Optional: unset means every channel at 0. */
      perChannel?: { red: ReduceNoiseChannel; green: ReduceNoiseChannel; blue: ReduceNoiseChannel };
    }
  // Filter ▸ Sharpen
  | {
      kind: "smartSharpen";
      /** 1–500 % */
      amount: number;
      /** 0.1–64 px: how wide the detail sharpened is. */
      radius: number;
      /** 0–100 %: detail smaller than this much contrast is left alone, so grain isn't sharpened. */
      reduceNoise: number;
      /** The blur the sharpening undoes. */
      remove: SmartSharpenRemove;
      /** −180…180°, anticlockwise from horizontal: the direction of a Motion Blur to remove. */
      angle: number;
      /**
       * 0–100 %: how much of the bright rim sharpening draws beside an edge
       * is held back. 100 % keeps every pixel within the brightest of its
       * neighbours (no light halo at all); 0 % is plain sharpening.
       */
      lightHalos: number;
      /** 0–100 %: the same for the dark rim on the other side of an edge. */
      darkHalos: number;
      /** Less sharpening in the shadows… */
      shadows: SharpenTonalFade;
      /** …and in the highlights, where it shows most as noise or clipping. */
      highlights: SharpenTonalFade;
    }
  // Filter ▸ Blur
  | { kind: "average" }
  | { kind: "blur" }
  | { kind: "blurMore" }
  | {
      kind: "boxBlur";
      /** 1–2000 px */
      radius: number;
    }
  | {
      kind: "gaussianBlur";
      /** 0.1–1000 px */
      radius: number;
    }
  | {
      kind: "lensBlur";
      depthSource: LensBlurDepthSource;
      /** 0–255: the depth that stays sharp. */
      focalDistance: number;
      invertDepth: boolean;
      /** Iris shape, by number of blades: 3 (triangle) – 8 (octagon). */
      blades: number;
      /** 0–100 px */
      radius: number;
      /** 0–100 */
      bladeCurvature: number;
      /** 0–360° */
      rotation: number;
      /** Specular highlights: 0–100 */
      brightness: number;
      /** Specular highlights: 0–255 levels */
      threshold: number;
      /** 0–100 % */
      noiseAmount: number;
      noiseDistribution: NoiseDistribution;
      noiseMonochromatic: boolean;
      /** The noise pattern, fixed per filter. */
      seed: number;
    }
  | {
      kind: "motionBlur";
      /** −360…360°, anticlockwise from horizontal */
      angle: number;
      /** 1–2000 px */
      distance: number;
    }
  | {
      kind: "radialBlur";
      /** 1–100 */
      amount: number;
      method: RadialBlurMethod;
      quality: RadialBlurQuality;
      /** Blur centre, 0–1 across and down the layer. */
      centerX: number;
      centerY: number;
    }
  | {
      kind: "shapeBlur";
      /** 5–1000 px */
      radius: number;
      shape: ShapeBlurShape;
    }
  | {
      kind: "smartBlur";
      /** 0.1–100 px */
      radius: number;
      /** 0.1–100 levels */
      threshold: number;
      quality: SmartBlurQuality;
      mode: SmartBlurMode;
    }
  | {
      kind: "surfaceBlur";
      /** 1–100 px */
      radius: number;
      /** 2–255 levels */
      threshold: number;
    }
  // Filter ▸ Other
  | {
      kind: "convertToAlpha";
      /** The colour that becomes transparent, "#rrggbb". */
      color: string;
      /** 0–100 %: colours this close to it become fully transparent. */
      transparencyThreshold: number;
      /** 0–100 %: colours this far from it stay fully opaque. */
      opacityThreshold: number;
    }
  | {
      kind: "custom";
      /** 5 × 5 weights, row by row, −999 to 999 each; the 13th is the pixel itself. */
      kernel: number[];
      /** 1–9999: what the weighted sum is divided by. */
      scale: number;
      /** −9999 to 9999 levels, added afterwards. */
      offset: number;
    }
  | {
      kind: "highPass";
      /** 0.1–1000 px */
      radius: number;
    }
  | {
      kind: "hsbHsl";
      /** What the three channels hold now. */
      input: ColorTriple;
      /** What they are rewritten as ("Row Order"). */
      output: ColorTriple;
    }
  | {
      kind: "maximum" | "minimum";
      /** 0.2–500 px */
      radius: number;
      preserve: MorphShape;
    }
  | {
      kind: "offset";
      /** Document px to the right (negative: left). */
      horizontal: number;
      /** Document px down (negative: up). */
      vertical: number;
      undefinedAreas: OffsetEdge;
    }
  // Filter ▸ Distort
  | {
      kind: "displace";
      /** −999 to 999 %: at 100 the map's lightest and darkest values move the picture 128 px across. */
      horizontalScale: number;
      /** −999 to 999 %, likewise down. */
      verticalScale: number;
      /** How a map that isn't the layer's size is laid over it. */
      mapMode: DisplaceMapMode;
      undefinedAreas: DistortEdge;
      /** A built-in map, or "image": the picture in `image`. */
      map: DisplacePreset | "image";
      image?: DisplaceMapImage;
    }
  | {
      kind: "pinch";
      /** −100 to 100 %: squeezes towards the centre; negative pushes outwards. */
      amount: number;
    }
  | {
      kind: "polarCoordinates";
      mode: PolarMode;
    }
  | {
      kind: "ripple";
      /** −999 to 999 % */
      amount: number;
      size: RippleSize;
    }
  | {
      kind: "shear";
      /** The curve from the top of the layer (y 0) to the bottom (y 1): [x, y], x −1 to 1 — half the layer's width each way. */
      points: [number, number][];
      undefinedAreas: DistortEdge;
    }
  | {
      kind: "spherize";
      /** −100 to 100 %: wraps the picture round a ball; negative, into a bowl. */
      amount: number;
      mode: SpherizeMode;
    }
  | {
      kind: "twirl";
      /** −999 to 999°: how far the centre turns, clockwise. */
      angle: number;
    }
  | {
      kind: "wave";
      /** 1–999 wave generators, added together. */
      generators: number;
      /** 1–999 px, least and most. */
      wavelengthMin: number;
      wavelengthMax: number;
      /** 1–999 px, least and most. */
      amplitudeMin: number;
      amplitudeMax: number;
      /** 0–100 %: how much of the waves moves the picture across, and down. */
      scaleH: number;
      scaleV: number;
      type: WaveType;
      undefinedAreas: DistortEdge;
      /** Fixes each generator's wavelength, height and start: Randomize draws another. */
      seed: number;
    }
  | {
      kind: "zigzag";
      /** −100 to 100 */
      amount: number;
      /** 0–20: how often the zigzag turns back between the centre and the edge. */
      ridges: number;
      style: ZigZagStyle;
    }
  // Filter ▸ Blur Gallery
  | BlurGallerySettings
  // Filter ▸ Camera Raw Filter
  | CameraRawSettings
  // Filter ▸ Filter Gallery
  | FilterGallerySettings
  // Filter ▸ Liquify
  | LiquifySettings
  // Filter ▸ Vanishing Point
  | VanishingPointSettings
  | StyleTransferSettings
  // Edit ▸ Puppet Warp
  | PuppetWarpSettings
  // Edit ▸ Perspective Warp
  | PerspectiveWarpSettings
  /**
   * A filter an extension provides (see lib/extensions). The one kind every
   * extension's filters share: which extension, which of its filters, and the
   * values of its options, as the extension's own controls describe them.
   */
  | {
      kind: "extension";
      extension: string;
      filter: string;
      /** The filter's name when it was applied: shown when the extension isn't there to ask. */
      name: string;
      values: Record<string, number | boolean | string>;
      /** How far the filter spreads what it draws, in document px. Optional: unset means it stays inside the picture. */
      reach?: number;
    };

export type FilterKind = FilterSettings["kind"];

/** Smart Sharpen ▸ Remove: the blur sharpening undoes. */
export type SmartSharpenRemove = "gaussian" | "lens" | "motion";

/** Smart Sharpen's Shadows or Highlights: how much less to sharpen in those tones. */
export interface SharpenTonalFade {
  /** 0–100 %: how much the sharpening is reduced there. 0 leaves it as it is. */
  fade: number;
  /** 0–100 %: how far into the midtones the tones counted as shadows (or highlights) reach. */
  tonalWidth: number;
  /** 1–100 px: the size of the area a pixel's tone is judged by. */
  radius: number;
}

/** Maximum and Minimum's Preserve: look in a square around each pixel, or in a disc. */
export type MorphShape = "squareness" | "roundness";
/** Offset's Undefined Areas: Set to Transparent, Repeat Edge Pixels, Wrap Around. */
export type OffsetEdge = "transparent" | "repeat" | "wrap";
/** The colour models HSB/HSL converts between. */
export type ColorTriple = "rgb" | "hsb" | "hsl";

/** What a distortion shows where it reaches past the layer: the far side of it (Wrap Around) or its edge again (Repeat Edge Pixels). */
export type DistortEdge = "wrap" | "repeat";
/** Displace: stretch the map over the layer, or lay it side by side at its own size. */
export type DisplaceMapMode = "stretch" | "tile";
/** Displace's built-in maps. */
export type DisplacePreset = "clouds" | "streaks" | "blocks";
/** A picture loaded as Displace's map, kept small: its red channel moves the layer across, its green channel down. */
export interface DisplaceMapImage {
  /** The file's name, for the dialog. */
  name: string;
  /** The picture's own size in px: what one tile covers. */
  width: number;
  height: number;
  /** The size it is kept at. */
  cols: number;
  rows: number;
  /** cols × rows pairs of bytes (red, green), row by row, as base64. */
  data: string;
}
export type PolarMode = "rectangularToPolar" | "polarToRectangular";
export type RippleSize = "small" | "medium" | "large";
export type SpherizeMode = "normal" | "horizontal" | "vertical";
export type WaveType = "sine" | "triangle" | "square";
export type ZigZagStyle = "aroundCenter" | "outFromCenter" | "pondRipples";

/* ---------- Edit ▸ Puppet Warp ---------- */

/** How stiff the mesh is: Rigid keeps every part its size, Distort lets parts grow and shrink as pins pull them. */
export type PuppetMode = "rigid" | "normal" | "distort";
/** How finely the layer is meshed: Fewer Points, Normal, More Points. */
export type PuppetDensity = "fewer" | "normal" | "more";

/** A pin: a point of the layer held where it was put, or dragged somewhere else. Positions are fractions of the layer. */
export interface PuppetPin {
  id: string;
  /** Where the pin sits on the layer as it was before any warp. */
  x: number;
  y: number;
  /** Where that point is now. */
  tx: number;
  ty: number;
  /** Auto: the mesh turns about the pin as it likes. Fixed: it is held at `angle`. */
  rotate: "auto" | "fixed";
  /** Degrees, clockwise on screen. */
  angle: number;
  /** Which part lies on top where the mesh folds over itself: higher is nearer. */
  depth: number;
}

/**
 * The warp itself: a triangle mesh over the layer, as it was (`rest`) and as
 * it is now (`pos`), both as fractions of the layer — so one mesh fits the
 * layer at any resolution. Packed as base64 (see puppetWarp.ts).
 */
export interface PuppetMesh {
  /** Number of vertices and triangles. */
  vertices: number;
  triangles: number;
  /** vertices × 2 floats each. */
  rest: string;
  pos: string;
  /** triangles × 3 vertex numbers, in the order they are drawn (back to front). */
  tris: string;
}

export interface PuppetWarpSettings {
  kind: "puppetWarp";
  mode: PuppetMode;
  density: PuppetDensity;
  /** Document px the mesh reaches past the layer's own edge (negative: inside it). */
  expansion: number;
  pins: PuppetPin[];
  /** Null until a pin has been placed. */
  mesh: PuppetMesh | null;
  showMesh: boolean;
}

/* ---------- Edit ▸ Perspective Warp ---------- */

/** A corner of a plane: where it was laid on the picture (Layout), and where it was dragged to (Warp). Fractions of the layer. */
export interface PerspectivePoint {
  x: number;
  y: number;
  wx: number;
  wy: number;
}

/** An edge straightened with Shift-click: its two corners stay on one vertical ("v") or horizontal ("h") line. */
export interface PerspectiveLock {
  a: number;
  b: number;
  axis: "h" | "v";
}

export interface PerspectiveWarpSettings {
  kind: "perspectiveWarp";
  points: PerspectivePoint[];
  /** Each plane: four corners (numbers into `points`), top-left, top-right, bottom-right, bottom-left. Joined planes share corners. */
  quads: [number, number, number, number][];
  locks: PerspectiveLock[];
  showGrid: boolean;
}

/* ---------- Filter ▸ Liquify ---------- */

/** The tools down the left of the Liquify workspace, in Photoshop's order. */
export type LiquifyTool =
  | "forwardWarp"
  | "reconstruct"
  | "smooth"
  | "twirl"
  | "pucker"
  | "bloat"
  | "pushLeft"
  | "freeze"
  | "thaw"
  | "face"
  | "hand"
  | "zoom";

/**
 * A grid of numbers over the layer, packed (see liquify.ts): the warp mesh
 * holds two per node — how far, in fractions of the layer's width and
 * height, the picture at that node is fetched from — and the freeze mask one.
 */
export interface LiquifyGrid {
  cols: number;
  rows: number;
  data: string;
}

/** Brush Tool Options. */
export interface LiquifyBrush {
  /** Diameter in document pixels, 1–15000. */
  size: number;
  /** 0–100: how far the full effect reaches towards the brush's edge. */
  density: number;
  /** 1–100: how strongly a drag distorts. */
  pressure: number;
  /** 0–100: how fast a tool held still (Twirl, Pucker, Bloat, Reconstruct…) works. */
  rate: number;
  /** A pen's pressure scales Pressure. */
  stylusPressure: boolean;
  /** The layer's edges stay where they are. */
  pinEdges: boolean;
}

/** Face-Aware Liquify's sliders, each −100…100. L and R are the eyes on the picture's left and right. */
export interface LiquifyFaceAdjust {
  eyeSizeL: number;
  eyeSizeR: number;
  eyeHeightL: number;
  eyeHeightR: number;
  eyeWidthL: number;
  eyeWidthR: number;
  eyeTiltL: number;
  eyeTiltR: number;
  eyeDistance: number;
  noseHeight: number;
  noseWidth: number;
  smile: number;
  upperLip: number;
  lowerLip: number;
  mouthWidth: number;
  mouthHeight: number;
  forehead: number;
  chinHeight: number;
  jawline: number;
  faceWidth: number;
}

/** A face Liquify knows about: where it is, and what was changed on it. Positions are fractions of the layer. */
export interface LiquifyFace {
  id: string;
  center: GalleryPoint;
  /** The face's oval, as fractions of the layer's width and height. */
  width: number;
  height: number;
  /** Degrees the face leans clockwise. */
  angle: number;
  leftEye: GalleryPoint;
  rightEye: GalleryPoint;
  nose: GalleryPoint;
  mouth: GalleryPoint;
  adjust: LiquifyFaceAdjust;
}

export interface LiquifySettings {
  kind: "liquify";
  /** What the brushes did; null when nothing is warped. */
  mesh: LiquifyGrid | null;
  /** Frozen areas (0–255 per node), kept so a re-opened smart filter still has them. */
  freeze: LiquifyGrid | null;
  faces: LiquifyFace[];
  brush: LiquifyBrush;
}

/* ---------- Filter ▸ Vanishing Point ---------- */

export type VpTool = "editPlane" | "createPlane" | "marquee" | "stamp" | "brush" | "transform" | "eyedropper" | "measure" | "hand" | "zoom";

/** Heal: Off copies as is, Luminance takes on the brightness around, On the colour and shading too. */
export type VpHeal = "off" | "luminance" | "on";

/** x0, y0, x1, y1 on a surface. */
export type VpRect = [number, number, number, number];

export type VpQuad = [GalleryPoint, GalleryPoint, GalleryPoint, GalleryPoint];

/** Top, right, bottom, left. */
export type VpEdge = 0 | 1 | 2 | 3;

/** A plane drawn with the Create Plane tool: four corners on the picture (fractions of the layer), clockwise from the top left. */
export interface VpRootPlane {
  id: string;
  quad: VpQuad;
  /** How much of the plane's surface it covers, once an edge has been stretched; unset: just the four corners. */
  extent?: VpRect;
}

/** A plane torn off another's edge: hinged on that edge, `angle` degrees to it (180 lies flat). */
export interface VpChildPlane {
  id: string;
  parent: string;
  edge: VpEdge;
  angle: number;
  /** How far it reaches from the hinge, in surface pixels. */
  length: number;
  /** How much of the hinge it spans, if not the parent's whole edge. */
  span?: [number, number];
}

export type VpPlane = VpRootPlane | VpChildPlane;

/**
 * Every edit is kept as what was done, on the surface of the planes it was
 * done on — connected planes share one surface, unfolded flat — and replayed
 * to draw the result. `group` is the id of the root plane of that surface.
 */
interface VpStroke {
  id: string;
  group: string;
  /** x, y pairs along the stroke. */
  points: number[];
  diameter: number;
  /** 0–100 */
  hardness: number;
  /** 0–100 */
  opacity: number;
  heal: VpHeal;
  /** The marquee the stroke was confined to. */
  clip?: VpRect;
}

export interface VpStampOp extends VpStroke {
  type: "stamp";
  srcGroup: string;
  /** Source = stroke point + offset, on the source surface. */
  offset: [number, number];
}

export interface VpBrushOp extends VpStroke {
  type: "brush";
  /** #rrggbb */
  color: string;
}

/** Where a floating selection sits, and how it was transformed. */
interface VpPlacement {
  id: string;
  group: string;
  center: [number, number];
  scaleX: number;
  scaleY: number;
  /** Degrees, on the surface. */
  rotation: number;
  /** Mirrored left–right. */
  flip: boolean;
  /** Mirrored top–bottom. */
  flop: boolean;
  feather: number;
  opacity: number;
  heal: VpHeal;
}

/** A marquee's contents copied somewhere else — or a marquee filled from somewhere else. */
export interface VpFloatOp extends VpPlacement {
  type: "float";
  srcGroup: string;
  srcRect: VpRect;
}

/** A pasted picture laid on a plane ("" = not on a plane yet: flat on the layer). */
export interface VpPasteOp extends VpPlacement {
  type: "paste";
  image: string;
  /** Its size on the surface before scaling. */
  width: number;
  height: number;
}

export type VpOp = VpStampOp | VpBrushOp | VpFloatOp | VpPasteOp;

export interface VpImage {
  id: string;
  /** A data: URL. */
  src: string;
  width: number;
  height: number;
}

export interface VpMeasure {
  id: string;
  group: string;
  a: [number, number];
  b: [number, number];
}

export interface VanishingPointSettings {
  kind: "vanishingPoint";
  /**
   * The layer's size in document pixels when the planes were drawn. All
   * geometry is worked out at this size and scaled to the layer, so the
   * edits stay put when the layer is resized. 0: not set yet.
   */
  refWidth: number;
  refHeight: number;
  planes: VpPlane[];
  ops: VpOp[];
  images: VpImage[];
  measures: VpMeasure[];
  /** Grid spacing on the planes, in surface pixels. */
  gridSize: number;
  /** What one surface pixel measures, once a measurement's length has been typed in. */
  measureScale: number;
  /** Draw the grids / the measurements into the result. */
  renderGrids: boolean;
  renderMeasurements: boolean;
}

/* ---------- Filter ▸ Style Transfer ---------- */

/** The built-in styles (see lib/stylize/presets): each a reference picture the editor paints itself. */
export type StylePresetId = "oilPaint" | "watercolor" | "inkSketch" | "popPoster" | "vintagePrint" | "pastelChalk" | "duotone" | "kraftPaper" | "linenCanvas";

/** Where a look comes from: a built-in style, or a reference image of the user's own. */
export type StyleSource =
  | { type: "preset"; preset: StylePresetId }
  | {
      type: "reference";
      name: string;
      /** A data: URL — the reference, shrunk: a look needs only a few hundred pixels. */
      src: string;
    };

/**
 * An AI model's rendering of the picture, kept in the settings so the
 * filter redraws without the model (and without the AI server).
 */
export interface StyleRender {
  /** A data: URL. */
  src: string;
  width: number;
  height: number;
  /** The model that made it, as the AI server names it. */
  model: string;
  /** The strength it was made at, 0–100: a lower Strength fades it; a higher one needs a new rendering. */
  strength: number;
  /** The style, mark size and seed it was made for (see styleKey): a rendering of other settings is not used. */
  styleKey: string;
  /** What the picture looked like then (see pictureSignature): once the picture changes, the rendering is of something else. */
  signature: string;
}

/**
 * Filter ▸ Style Transfer: the picture restyled after a reference image or
 * a built-in style. Without `render` it is drawn by the built-in engine
 * (lib/stylize/engine) from these settings alone; with one, the rendering
 * is shown — faded by Strength — for as long as it matches the picture.
 */
export interface StyleTransferSettings {
  kind: "styleTransfer";
  style: StyleSource;
  /** 0–100: how far the picture is pushed toward the style. */
  strength: number;
  /** 0–100: how far detail is gathered into brush-like areas (built-in engine). */
  simplify: number;
  /** 0–100: how much of the style's surface — brush marks, grain, weave — is laid on (built-in engine). */
  texture: number;
  /** 25–400 %: the size of the style's marks relative to the picture. */
  scale: number;
  /** Keep the picture's own colours: only its lightness, brushwork and surface change. */
  preserveColor: boolean;
  /** Where the surface is laid, and the seed an AI model starts from. */
  seed: number;
  render?: StyleRender;
}

/* ---------- Filter ▸ Filter Gallery ---------- */

/** The six folders of Photoshop's Filter Gallery. */
export type GalleryCategory = "artistic" | "brushStrokes" | "distort" | "sketch" | "stylize" | "texture";

/** Every filter the Filter Gallery offers (Photoshop's 47). */
export type GalleryFilterId =
  // Artistic
  | "coloredPencil"
  | "cutout"
  | "dryBrush"
  | "filmGrain"
  | "fresco"
  | "neonGlow"
  | "paintDaubs"
  | "paletteKnife"
  | "plasticWrap"
  | "posterEdges"
  | "roughPastels"
  | "smudgeStick"
  | "sponge"
  | "underpainting"
  | "watercolor"
  // Brush Strokes
  | "accentedEdges"
  | "angledStrokes"
  | "crosshatch"
  | "darkStrokes"
  | "inkOutlines"
  | "spatter"
  | "sprayedStrokes"
  | "sumiE"
  // Distort
  | "diffuseGlow"
  | "glass"
  | "oceanRipple"
  // Sketch
  | "basRelief"
  | "chalkCharcoal"
  | "charcoal"
  | "chrome"
  | "conteCrayon"
  | "graphicPen"
  | "halftonePattern"
  | "notePaper"
  | "photocopy"
  | "plaster"
  | "reticulation"
  | "stamp"
  | "tornEdges"
  | "waterPaper"
  // Stylize
  | "glowingEdges"
  // Texture
  | "craquelure"
  | "grain"
  | "mosaicTiles"
  | "patchwork"
  | "stainedGlass"
  | "texturizer";

/** A filter's settings: each control's value by key (see GALLERY_FILTERS for the controls). */
export type GalleryParams = Record<string, number | string | boolean>;

/**
 * One effect layer in the Filter Gallery: a filter with its settings. The
 * layers stack like Photoshop's, applied bottom to top — and, beyond
 * Photoshop, each can blend onto the ones beneath it.
 */
export interface GalleryEffect {
  id: string;
  filter: GalleryFilterId;
  params: GalleryParams;
  /** The eye beside the layer. */
  visible: boolean;
  /** 0–100 % */
  opacity: number;
  blendMode: BlendMode;
}

export interface FilterGallerySettings {
  kind: "filterGallery";
  /** Bottom to top: the order they apply. */
  effects: GalleryEffect[];
  /**
   * The ink and paper of the Sketch filters (and Neon Glow, Diffuse Glow,
   * Stained Glass, …): the foreground and background colours when the
   * gallery opened, as Photoshop uses them — kept with the filter so a
   * smart filter renders the same tomorrow. #rrggbb.
   */
  foreground: string;
  background: string;
  /** The grain, fibres and cells, fixed per filter. */
  seed: number;
}

/* ---------- Image ▸ Mode ---------- */

/** Image ▸ Mode: the document's colour model. */
export type ColorModel = "rgb" | "grayscale" | "duotone" | "cmyk" | "lab";

export interface ColorMode {
  model: ColorModel;
  /** Bits per channel. */
  depth: 8 | 16;
}

/**
 * A filter applied to a smart object. It never touches the contents: the
 * smart object is redrawn with the filters on top, so each one can be
 * switched off, re-edited or deleted at any time.
 */
export interface SmartFilter {
  id: string;
  enabled: boolean;
  settings: FilterSettings;
  /** Smart filter blending options: how the filtered result blends with what is beneath it in the stack. */
  blendMode: BlendMode;
  /** 0–100 % */
  opacity: number;
}

/* ---------------------------------------------------------------------------
 * The filter graph of a smart object
 * ------------------------------------------------------------------------ */

/** Common to every node: where it sits in the editor, and whether it is switched on. */
interface GraphNodeBase {
  id: string;
  /** Position in the graph editor, px. Never affects the picture. */
  x: number;
  y: number;
  /** False: the node is bypassed — its main input passes straight through. Unset means on. */
  enabled?: boolean;
  /** The user's own name for it. Unset: named after what it does. */
  name?: string;
}

/**
 * A node of a filter graph. Inputs (nothing wired in): the smart object's
 * contents, another layer of the design, a mask. Processing: a filter, an
 * adjustment, two pictures blended, two pictures mixed through a mask. And
 * the output, which is what the layer shows.
 */
export type GraphNode =
  | (GraphNodeBase & { kind: "source" })
  | (GraphNodeBase & {
      kind: "layer";
      /** The layer of the design this node brings in. */
      layerId: string;
      /** Where it lies on the label, seen through this layer's box — or stretched to fill the box. */
      fit: "place" | "stretch";
    })
  | (GraphNodeBase & {
      kind: "mask";
      /** This layer's filter mask or layer mask, a saved selection (alpha channel), or a selection kept in the node. */
      from: "filterMask" | "layerMask" | "channel" | "own";
      /** `from: "channel"`: the alpha channel's id. */
      channelId?: string;
      /** `from: "own"`: the picture, laid over the whole label like an alpha channel. */
      own?: { src: string; pxWidth: number; pxHeight: number };
      invert?: boolean;
    })
  | (GraphNodeBase & { kind: "filter"; settings: FilterSettings; blendMode: BlendMode; /** 0–100 % */ opacity: number })
  | (GraphNodeBase & { kind: "adjustment"; adjustment: Adjustment })
  | (GraphNodeBase & { kind: "blend"; blendMode: BlendMode; /** 0–100 % */ opacity: number })
  | (GraphNodeBase & { kind: "mix"; invert?: boolean })
  | (GraphNodeBase & { kind: "output" });

export type GraphNodeKind = GraphNode["kind"];

/** An input of a node: "in" (filter, adjustment, output), "base" / "top" (blend), "a" / "b" / "mask" (mix). */
export type GraphPort = "in" | "base" | "top" | "a" | "b" | "mask";

/** The output of `from` feeding input `port` of `to`. An input takes one wire; an output feeds any number. */
export interface GraphWire {
  from: string;
  to: string;
  port: GraphPort;
}

/**
 * A smart object's filtering as a graph instead of a list: branches, blends
 * and masks between any of its steps. Acyclic, with exactly one output.
 */
export interface NodeGraph {
  nodes: GraphNode[];
  wires: GraphWire[];
}

/**
 * What a smart object holds: the original layers, untouched, laid out on
 * their own canvas of `width` × `height` mm. Lives on the design and is
 * shared by every instance pointing at it (Photoshop's linked instances).
 */
export interface SmartObjectSource {
  id: string;
  name: string;
  /** mm */
  width: number;
  /** mm */
  height: number;
  elements: LabelElement[];
  groups?: LayerGroup[];
  /**
   * Set when these contents were placed from the asset library (see
   * lib/assets): which asset, and which revision of it they are a copy of.
   * Optional: unset means contents of the design's own.
   */
  asset?: AssetLink;
}

/**
 * Contents placed from the asset library, and how they stand to it. The
 * design keeps its own copy of the contents — it opens anywhere, with or
 * without the library — and the link says when the library has moved on.
 */
export interface AssetLink {
  /** The library asset's id. */
  id: string;
  /** The asset's revision these contents are a copy of (when the asset last changed, ms since 1970). */
  revision: number;
  /** The contents were edited in this design since: they no longer follow the library until pushed to it or reverted. */
  edited?: boolean;
}

/**
 * A smart object layer. Its box shows the source's contents stretched over
 * it, so any transform is non-destructive; smart filters apply on top.
 */
export interface SmartObjectElement extends ElementBase {
  type: "smart";
  /** The SmartObjectSource on the design this instance shows. */
  sourceId: string;
  /** Smart filters, bottom (first applied) to top. */
  filters?: SmartFilter[];
  /** The "Smart Filters" row's eye: off hides every smart filter at once. Unset means on. */
  filtersEnabled?: boolean;
  /** Where the smart filters show (white) or not (black), over the layer box. */
  filterMask?: LayerMask;
  /**
   * The filter graph, once the filtering is more than a list. It then stands
   * in for `filters` (which is left empty); `filtersEnabled` and
   * `filterMask` (through a mask node) still apply.
   */
  graph?: NodeGraph;
}

/**
 * A font file embedded in the design. Stored as a data URL so it survives
 * reloads and travels with an export, exactly like an uploaded image.
 */
export interface CustomFont {
  id: string;
  /** The family name, as referenced by Typography.fontFamily. */
  family: string;
  /** data:font/... or data:application/font... URL holding the file. */
  src: string;
  /** Weight this file supplies; "normal"/"bold" or a numeric range. */
  weight: string;
  style: "normal" | "italic";
}

/**
 * A ruler guide: a line across the document at `position` mm. A "vertical"
 * guide is constant x, dragged out of the left ruler; a "horizontal" one is
 * constant y, from the top ruler.
 */
/** A language spell check has a dictionary for. */
export type SpellLanguage = "en-US" | "en-GB" | "fr" | "es" | "nl";

/** A design's spell check settings. Every field optional: unset means the default. */
/** What the colour vision check was told about this design. */
export interface DesignColorVision {
  /** Findings "Ignore" told it to stop showing (see lib/color/visionCheck: an issue's id). */
  ignored?: string[];
}

export interface DesignSpelling {
  /** Check this design's type layers and underline what is wrong. Unset: on. */
  enabled?: boolean;
  /** Unset: the browser's language, where there is a dictionary for it, else English (US). */
  language?: SpellLanguage;
  /** Words "Ignore" told it to stop flagging in this design, lower case. */
  ignored?: string[];
}

/**
 * A slice (Slice tool): a rectangle of the label exported as a picture of
 * its own — a carousel's slides, say. Not a layer: the label never draws it.
 */
export interface Slice {
  id: string;
  /** Names its file on export. Optional: unset, the slice goes by its number in reading order. */
  name?: string;
  /** mm from the label's top-left corner; always on the label. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Guide {
  id: string;
  orientation: "horizontal" | "vertical";
  /** mm from the label's top-left corner. May sit outside the label. */
  position: number;
  /** Overrides the guide colour from Guide options. Optional: unset uses it. */
  color?: string;
  /**
   * Set on guides made by "New Guides from Shape": the layer they came from,
   * so they can be cleared apart from the canvas guides.
   */
  layerId?: string;
}

/**
 * A measurement: a line from `a` to `b`. With `c` it is a protractor — a
 * second segment from `a` to `c` — and reads the angle between the two.
 */
export interface MeasureLine {
  id: string;
  /** Label mm. The vertex, when there is a second segment. */
  a: { x: number; y: number };
  b: { x: number; y: number };
  c?: { x: number; y: number };
}

/** A Count tool marker. Its number is its place in the list. */
export interface CountMarker {
  id: string;
  /** Label mm. */
  x: number;
  y: number;
}

/** A note pinned to the canvas. */
export interface NotePin {
  id: string;
  /** Label mm. */
  x: number;
  y: number;
  text: string;
}

/**
 * The working overlay: measurements, count markers and notes. Saved with the
 * design, but never part of the label — printed or exported only on request.
 */
export interface Annotations {
  measures: MeasureLine[];
  counts: CountMarker[];
  notes: NotePin[];
}

export interface LabelDesign {
  id: string;
  name: string;
  /** mm */
  width: number;
  /** mm */
  height: number;
  /** the unit the editor displays geometry in */
  unit: Unit;
  /**
   * Image ▸ Image Size: the document's resolution, pixels per inch. Its pixel
   * dimensions are the print size at this resolution (exactly as an export at
   * this DPI); new pixel layers are made at it, and Export starts at it.
   * Optional: unset means 300.
   */
  resolution?: number;
  background: string;
  border: Border;
  elements: LabelElement[];
  /** Fonts uploaded with this design. Optional: older saves predate it. */
  fonts?: CustomFont[];
  /** Layer groups. Optional: older saves predate them. */
  groups?: LayerGroup[];
  /** The light shared by styles set to "Use Global Light". Optional: unset means 120° / 30°. */
  globalLight?: GlobalLight;
  /**
   * When the design was last changed (ms since 1970), for "last edited" on
   * the Home screen. Optional: older saves predate it.
   */
  updatedAt?: number;
  /** Smart object contents, shared by their instances. Optional: unset means none. */
  smartObjects?: SmartObjectSource[];
  /**
   * Set on the temporary design a smart object's contents open in (Edit
   * Contents): every change here flows back into that source on the parent.
   */
  smartContentOf?: { designId: string; sourceId: string };
  /**
   * Image ▸ Mode. Optional: unset means RGB Color, 8 bits/channel. Grayscale
   * shows (and prints) the design in grey; some filters, such as the Filter
   * Gallery, need particular modes, as in Photoshop.
   */
  colorMode?: ColorMode;
  /**
   * Image ▸ Mode ▸ Duotone's inks and curves. Used while the mode is Duotone,
   * and kept when it isn't, so switching back brings the same duotone back.
   * Optional: unset means none has been set up.
   */
  duotone?: Duotone;
  /** Window ▸ Spot inks: the design's named inks, in print order. Optional: unset means process colour only. */
  spotInks?: SpotInk[];
  /**
   * The sample the editor opens with the first time, as long as nothing has
   * been changed in it: not yet a project of the user's own, so Home doesn't
   * list it among theirs (see `isStarter` in lib/home.ts). Optional: unset
   * means an ordinary design.
   */
  starter?: true;
  /** Window ▸ Styles: the document's character and paragraph styles. Optional: unset means none. */
  textStyles?: TextStyles;
  /** View ▸ Guides. Optional: unset means none. */
  guides?: Guide[];
  /** Measurements, count markers and notes. Optional: unset means none. */
  annotations?: Annotations;
  /** The Paths panel: the Work Path and saved paths. Optional: unset means none. */
  paths?: DesignPath[];
  /** The Channels panel's alpha channels (saved selections). Optional: unset means none. */
  channels?: AlphaChannel[];
  /** The Timeline panel's frame animation. Optional: unset means none. */
  animation?: FrameAnimation;
  /** Motion mode's timeline: clips and keyframes. Optional: unset means the design does not move. */
  motion?: DesignMotion;
  /** The Slice tool's slices: pieces exported as pictures of their own. Optional: unset means none. */
  slices?: Slice[];
  /** Spell check for this design (Spelling panel). Optional: unset means checked, in the default language. */
  spelling?: DesignSpelling;
  /** The colour vision check for this design (View ▸ Proof Setup). Optional: unset means nothing ignored. */
  colorVision?: DesignColorVision;
  /**
   * Set when this design is one artboard of a document that holds several
   * (the front and the back of a label, one label in three sizes). Optional:
   * unset means a document of its own.
   */
  artboard?: ArtboardInfo;
}

/**
 * One artboard's place in its document. The artboards of a document are the
 * designs that carry the same `documentId`, in the order the designs are
 * kept; each is a canvas of its own, with its own size and layers. They share
 * the document's name (every artboard's `name`), fonts, unit, resolution and
 * colour mode.
 */
export interface ArtboardInfo {
  documentId: string;
  /** The artboard's own name ("Front"). */
  name: string;
  /** Left out of exports and print runs of the document. Optional: unset means included. */
  skip?: boolean;
  /** How many of it an export or a print run of the document makes. Optional: unset means one. */
  copies?: number;
}

/**
 * Rows from a spreadsheet driving a print run: one label per row, with the
 * chosen columns shown in place of the layers they are pointed at. Only the
 * columns in use are kept.
 */
export interface PrintData {
  /** The file the rows came from, for display. */
  fileName: string;
  /** The design the columns were mapped on; other designs print the plain numbered run. */
  designId: string;
  /** Column names, as in the file's first row (or "Column 1", …). */
  columns: string[];
  /** One entry per label, each with a cell for every column. */
  rows: string[][];
  /** Layer id → index into `columns`. Text and serial-number layers only. */
  mapping: Record<string, number>;
  /** Layers whose visibility, colour or picture follows the data. Optional: unset means none. */
  bindings?: DataBinding[];
  /**
   * Single records put right by hand: row index → what is overridden → its
   * value. The key is `layerId:property` (see `overrideKey`), where the
   * property is a binding's or "text"; the value is written as a rule's
   * result is (or, for text, is the text). Optional: unset means none.
   */
  overrides?: Record<string, Record<string, string>>;
}

/** What of a layer the data can decide. */
export type DataBindingProperty = "visible" | "color" | "image";

/** How a rule reads its cell. The comparisons are of numbers ("€ 4,50" is 4.5). */
export type DataRuleOp = "yes" | "no" | "is" | "isNot" | "contains" | "gt" | "gte" | "lt" | "lte" | "empty" | "filled";

/** "When `column` `op` `value`, the layer gets `result`." */
export interface DataRule {
  id: string;
  /** Index into the data's `columns`. */
  column: number;
  op: DataRuleOp;
  /** What the cell is compared with. Unused by yes / no / empty / filled. */
  value: string;
  /** Visibility: "show" or "hide". Colour: a CSS colour. Picture: the name of one of the binding's `images`. */
  result: string;
}

/** A picture a binding can put in an image layer, known by its file name. */
export interface DataImage {
  name: string;
  src: string;
}

/**
 * One property of one layer, decided per record. The first rule that holds
 * wins; when none does, the cell of `column` is read as the value itself (a
 * yes/no, a colour, a picture's name), and failing that `otherwise` applies —
 * or the layer stays as designed.
 */
export interface DataBinding {
  id: string;
  layerId: string;
  property: DataBindingProperty;
  /** The column whose cell is the value itself. Optional: unset means only the rules decide. */
  column?: number;
  rules: DataRule[];
  /** What the layer gets when nothing above decides, written like a rule's result. Optional: unset means as designed. */
  otherwise?: string;
  /** Picture bindings: what cells and rules choose between. */
  images?: DataImage[];
}

export interface PrintSettings {
  startNumber: number;
  /** How many labels the numbered run prints. With `data`, its rows decide instead. */
  count: number;
  /** mm — space between labels on the sheet */
  gap: number;
  /** A CSV driving the run. Unset: plain sequential numbering. */
  data?: PrintData;
}

export interface AppState {
  version: 1;
  designs: LabelDesign[];
  activeId: string | null;
  print: PrintSettings;
}
