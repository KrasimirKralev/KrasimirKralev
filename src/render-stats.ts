import type { Stats } from './fetch-stats';

/**
 * GitHub's own colours (Primer) for each theme, so the card sits on the profile
 * like one of GitHub's boxes. The background is painted rather than left
 * transparent: the card is also seen on its own when someone opens the image.
 */
export interface StatsTheme {
  name: 'light' | 'dark';
  /** The page canvas. */
  bg: string;
  /** The card outline and the hairlines between its sections. */
  border: string;
  /** Figures and the labels over them. */
  fg: string;
  /** Captions, quiet lines and the footnote. */
  muted: string;
}

export const STATS_LIGHT: StatsTheme = {
  name: 'light',
  bg: '#ffffff',
  border: '#d1d9e0',
  fg: '#1f2328',
  muted: '#59636e',
};

export const STATS_DARK: StatsTheme = {
  name: 'dark',
  bg: '#0d1117',
  border: '#3d444d',
  fg: '#f0f6fc',
  muted: '#9198a1',
};

/** Words, or a figure among them; figures are set in the strong ink. */
export type Piece = string | { figure: string };

/** One stat tile: a big figure and what it counts, in a column of the card's grid. */
export interface Tile {
  /** 0 to COLUMNS - 1; a tile reaches to the next tile in its row. */
  column: number;
  value: string;
  captions: Piece[][];
}

/** A line under a group's tiles; a quiet one is set small and grey throughout. */
export interface Note {
  pieces: Piece[];
  quiet: boolean;
}

/** Tiles under one label: the year so far, or a project. */
export interface Group {
  label: string;
  tiles: Tile[];
  notes: Note[];
}

/** The card's content, before layout. */
export interface Card {
  rows: Group[][];
  /** The latest release, on a line of its own; null while nothing is released. */
  shipping: Piece[] | null;
  footnote: string;
}

/** The card's grid: the year's three figures stand over columns 0, 2 and 4. */
export const COLUMNS = 5;

const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
const repositories = (n: number) => plural(n, 'repository', 'repositories');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

/**
 * "2026-12-02" as "2 Dec 2026". Read from the string itself: a Date would move
 * the day with the time zone of whoever renders it.
 */
export function formatDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  if (!match || !month || Number(match[3]) < 1 || Number(match[3]) > 31) return date;
  return `${Number(match[3])} ${month.slice(0, 3)} ${match[1]}`;
}

/** The month of `day`, with its year only when that is not the year the card counts. */
export function sinceMonth(day: string, countedOn: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(day);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  if (!match || !month) return day;
  return match[1] === countedOn.slice(0, 4) ? month : `${month} ${match[1]}`;
}

/** "ClawBox v4.4.0, released 28 Nov 2026 · 29 releases since March", or nothing to ship yet. */
function shippingLine(stats: Stats): Piece[] | null {
  const { label, releases } = stats.home;
  if (!releases.latest || !releases.first) return null;
  return [
    { figure: `${label} ${releases.latest.tag}` },
    `, released ${formatDate(releases.latest.date)} · `,
    { figure: fmt(releases.count) },
    ` ${plural(releases.count, 'release')} since ${sinceMonth(releases.first, stats.date)}`,
  ];
}

/** The quiet line at the foot of the card. */
const footnote = (stats: Stats) =>
  `Recounted daily from the GitHub API · as of ${formatDate(stats.date)}`;

/** What the card says, group by group; every number comes from the data. */
export function statsCard(stats: Stats): Card {
  const { thisYear: year, home, org } = stats;
  const rows: Group[][] = [
    [
      {
        label: `${year.year} so far`,
        tiles: [
          {
            column: 0,
            value: fmt(year.contributions),
            captions: [[plural(year.contributions, 'contribution')]],
          },
          {
            column: 2,
            value: fmt(year.pullRequests),
            captions: [[`${plural(year.pullRequests, 'PR')} opened in public repos`]],
          },
          {
            column: 4,
            value: fmt(year.repositories),
            captions: [[`public ${plural(year.repositories, 'repo')}`], ['with commits']],
          },
        ],
        notes: [],
      },
    ],
    [
      {
        label: home.label,
        tiles: [
          { column: 0, value: fmt(home.opened), captions: [[`${plural(home.opened, 'PR')} opened`]] },
          { column: 1, value: fmt(home.merged), captions: [['merged']] },
        ],
        notes: home.rank
          ? [
              {
                quiet: false,
                pieces: [
                  { figure: `#${home.rank.rank} of ${fmt(home.rank.of)}` },
                  ` ${plural(home.rank.of, 'contributor')}`,
                ],
              },
            ]
          : [],
      },
      {
        label: org.label,
        tiles: [
          { column: 2, value: fmt(org.opened), captions: [[`${plural(org.opened, 'PR')} opened`]] },
          { column: 3, value: fmt(org.merged), captions: [['merged']] },
          { column: 4, value: fmt(org.repos), captions: [[repositories(org.repos)]] },
        ],
        notes: stats.ranks.map((r) => ({
          quiet: true,
          pieces: [`#${r.rank} of ${fmt(r.of)} ${plural(r.of, 'contributor')} in ${r.repo}`],
        })),
      },
    ],
  ];
  return { rows, shipping: shippingLine(stats), footnote: footnote(stats) };
}

const pieceText = (p: Piece) => (typeof p === 'string' ? p : p.figure);

/**
 * The card for screen readers: the title carries the year so far, the
 * description the projects, the release and the date.
 */
export function statsSummary(stats: Stats): { title: string; desc: string } {
  const { thisYear: year, home, org } = stats;
  const title =
    `${year.year} so far: ${fmt(year.contributions)} ${plural(year.contributions, 'contribution')}, ` +
    `${fmt(year.pullRequests)} ${plural(year.pullRequests, 'PR')} opened in public repositories, ` +
    `commits in ${fmt(year.repositories)} public ${repositories(year.repositories)}`;
  const homeRank = home.rank
    ? `, #${home.rank.rank} of ${fmt(home.rank.of)} ${plural(home.rank.of, 'contributor')}`
    : '';
  const orgRanks = stats.ranks
    .map((r) => `#${r.rank} of ${fmt(r.of)} ${plural(r.of, 'contributor')} in ${r.repo}`)
    .join(', ');
  const shipping = shippingLine(stats);
  const desc = [
    `${home.label}: ${fmt(home.opened)} ${plural(home.opened, 'PR')} opened, ${fmt(home.merged)} merged${homeRank}.`,
    `${org.label}: ${fmt(org.opened)} ${plural(org.opened, 'PR')} opened, ${fmt(org.merged)} merged ` +
      `across ${fmt(org.repos)} ${repositories(org.repos)}${orgRanks ? `; ${orgRanks}` : ''}.`,
    shipping ? `Now shipping ${shipping.map(pieceText).join('').replace(' · ', '; ')}.` : '',
    `Recounted daily from the GitHub API, as of ${formatDate(stats.date)}.`,
  ];
  return { title, desc: desc.filter(Boolean).join(' ') };
}

// --- Layout -------------------------------------------------------------------

/**
 * The width of a GitHub profile README's content column on a desktop screen
 * (measured: 846 px from 1280 px wide up). At this width the card is drawn one
 * to one and lines up with the game and the code blocks; narrower screens
 * scale it down.
 */
export const CARD_WIDTH = 846;
const PAD_X = 24;
const PAD_TOP = 24;
const INNER = CARD_WIDTH - PAD_X * 2;
/** Clear space between the end of one tile's text and the next tile. */
const GUTTER = 20;

const SIZE = { label: 14, value: 40, caption: 14, note: 14, quiet: 13, footnote: 12 };
/** The smallest a label may shrink to fit before it is shortened instead. */
const MIN_LABEL = 12;

// Baselines, measured from the top of a row (the top of the label's capitals).
const LABEL_Y = 10;
const VALUE_Y = LABEL_Y + 20 + Math.round(SIZE.value * 0.72);
const CAPTION_Y = VALUE_Y + 26;
const STEP = 20;
/** From the last caption to the first line under the tiles. */
const NOTE_GAP = 26;
/** Room under the last baseline for descenders. */
const DESCENT = 5;
/** Clear space above and below the hairline between two rows. */
const ROW_GAP = 22;
const COLUMN_WIDTH = INNER / COLUMNS;
const columnX = (column: number) => Math.round(PAD_X + column * COLUMN_WIDTH);
/** The words that open the release line, set like a label. */
const SHIPPING = 'Now shipping';
// The footnote sits in a band of its own under a hairline, like a GitHub box footer.
const RULE_GAP = 20;
const NOTE_Y = 25;
const NOTE_PAD = 16;

const FONT_STACK = `-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif`;

export type Style = 'label' | 'value' | 'words' | 'figure' | 'note';
/** Styles set in the semibold weight; the width budget needs to know. */
const STRONG: Record<Style, boolean> = {
  label: true,
  value: true,
  words: false,
  figure: true,
  note: false,
};

export interface Run {
  style: Style;
  text: string;
  size: number;
}

/** One line of text: a single <text> element, its runs flowing one after another. */
export interface Line {
  x: number;
  y: number;
  /** How wide the line may be before it reaches the next tile or the card's edge. */
  maxWidth: number;
  runs: Run[];
}

export interface CardLayout {
  width: number;
  height: number;
  /** y of each hairline between two rows. */
  dividers: number[];
  /** y of the hairline above the footnote. */
  ruleY: number;
  lines: Line[];
}

/**
 * Generous character widths in em, [regular, semibold]: each class at or above
 * its widest glyph in DejaVu Sans, the widest font a viewer is likely to get
 * from the system stack. An SVG shown as an image cannot load a web font, so
 * the real font is unknown; budgeting for the widest keeps every line inside
 * its tile whichever font it is.
 */
const ADVANCE: [RegExp, number, number][] = [
  [/[0-9]/, 0.66, 0.72],
  [/#/, 0.86, 0.86],
  [/[ .,:;'!|/()\-·ijlftr]/, 0.42, 0.5],
  [/[a-ln-vx-z]/, 0.66, 0.72],
  [/[A-LN-VX-Z]/, 0.8, 0.86],
];
/** m, w, M, W, '…', '@', '%' and any character not listed: as wide as the widest glyph. */
const WIDEST: [number, number] = [1.0, 1.1];

function advance(ch: string, strong: boolean): number {
  const row = ADVANCE.find(([pattern]) => pattern.test(ch));
  const [regular, semibold] = row ? [row[1], row[2]] : WIDEST;
  return strong ? semibold : regular;
}

/** The widest a run of text is likely to be, in px. */
export function estimateWidth(text: string, size: number, strong: boolean): number {
  let em = 0;
  for (const ch of text) em += advance(ch, strong);
  return em * size;
}

export const lineWidth = (runs: Run[]) =>
  runs.reduce((sum, r) => sum + estimateWidth(r.text, r.size, STRONG[r.style]), 0);

/** Scale a line's runs down together until it fits; numbers are never cut. */
function shrinkToFit(runs: Run[], maxWidth: number): Run[] {
  const width = lineWidth(runs);
  if (width <= maxWidth) return runs;
  const scale = maxWidth / width;
  return runs.map((r) => ({ ...r, size: Math.floor(r.size * scale * 10) / 10 }));
}

/** A name that does not fit even at the smallest size loses its end to an ellipsis. */
function fitLabel(text: string, maxWidth: number): Run {
  const fits = (t: string, size: number) => estimateWidth(t, size, STRONG.label) <= maxWidth;
  for (let size = SIZE.label; size >= MIN_LABEL; size--) {
    if (fits(text, size)) return { style: 'label', text, size };
  }
  const chars = [...text];
  const shortened = (n: number) => `${chars.slice(0, n).join('')}…`;
  let keep = chars.length - 1;
  while (keep > 1 && !fits(shortened(keep), MIN_LABEL)) keep--;
  return { style: 'label', text: shortened(keep), size: MIN_LABEL };
}

const toRuns = (pieces: Piece[], size: number, quiet = false): Run[] =>
  pieces.map((p) => ({
    style: typeof p === 'string' || quiet ? 'words' : 'figure',
    text: pieceText(p),
    size,
  }));

/**
 * One row of groups on the card's grid. Every figure in a row is set at one
 * size: if one has to shrink to fit, they all do.
 */
function layoutRow(groups: Group[], top: number): { lines: Line[]; bottom: number } {
  const right = CARD_WIDTH - PAD_X;
  const lines: Line[] = [];
  const tiles = groups.flatMap((g) => g.tiles).sort((a, b) => a.column - b.column);
  // A tile, or a group, reaches to the next one in the row, or to the card's padding.
  const reach = (x: number, nextXs: number[]) => {
    const next = nextXs.filter((n) => n > x).sort((a, b) => a - b)[0];
    return Math.floor((next === undefined ? right : next - GUTTER) - x);
  };
  const tileXs = tiles.map((t) => columnX(t.column));
  const groupXs = groups.map((g) => columnX(Math.min(...g.tiles.map((t) => t.column))));

  const valueScale = Math.min(
    1,
    ...tiles.map((tile, i) => reach(tileXs[i]!, tileXs) / estimateWidth(tile.value, SIZE.value, true)),
  );
  const valueSize = Math.floor(SIZE.value * valueScale * 10) / 10;
  const captionLines = Math.max(...tiles.map((t) => t.captions.length));

  // Labels first, then the tiles, then the lines under them: the order a reader takes.
  groups.forEach((group, i) => {
    const x = groupXs[i]!;
    const maxWidth = reach(x, groupXs);
    lines.push({ x, y: top + LABEL_Y, maxWidth, runs: [fitLabel(group.label, maxWidth)] });
  });
  tiles.forEach((tile, i) => {
    const x = tileXs[i]!;
    const maxWidth = reach(x, tileXs);
    lines.push({ x, y: top + VALUE_Y, maxWidth, runs: [{ style: 'value', text: tile.value, size: valueSize }] });
    tile.captions.forEach((caption, n) => {
      const runs = shrinkToFit(toRuns(caption, SIZE.caption), maxWidth);
      lines.push({ x, y: top + CAPTION_Y + n * STEP, maxWidth, runs });
    });
  });

  const notesTop = CAPTION_Y + (captionLines - 1) * STEP + NOTE_GAP;
  let last = CAPTION_Y + (captionLines - 1) * STEP;
  groups.forEach((group, i) => {
    const x = groupXs[i]!;
    const maxWidth = reach(x, groupXs);
    group.notes.forEach((note, n) => {
      const y = notesTop + n * STEP;
      last = Math.max(last, y);
      const size = note.quiet ? SIZE.quiet : SIZE.note;
      lines.push({ x, y: top + y, maxWidth, runs: shrinkToFit(toRuns(note.pieces, size, note.quiet), maxWidth) });
    });
  });
  return { lines, bottom: top + last + DESCENT };
}

/** Where every line of the card goes, and how big the card is. */
export function layoutStats(stats: Stats): CardLayout {
  const card = statsCard(stats);
  const lines: Line[] = [];
  const dividers: number[] = [];
  // Each section after the first starts under a hairline.
  const nextTop = (bottom: number) => {
    const divider = bottom + ROW_GAP;
    dividers.push(divider);
    return divider + 1 + ROW_GAP;
  };

  let bottom = PAD_TOP;
  card.rows.forEach((row, i) => {
    const placed = layoutRow(row, i === 0 ? PAD_TOP : nextTop(bottom));
    lines.push(...placed.lines);
    bottom = placed.bottom;
  });
  if (card.shipping) {
    const y = nextTop(bottom) + LABEL_Y;
    const runs: Run[] = [
      { style: 'label', text: SHIPPING, size: SIZE.label },
      { style: 'words', text: '   ', size: SIZE.note },
      ...toRuns(card.shipping, SIZE.note),
    ];
    lines.push({ x: PAD_X, y, maxWidth: INNER, runs: shrinkToFit(runs, INNER) });
    bottom = y + DESCENT;
  }

  const ruleY = bottom + RULE_GAP;
  const noteY = ruleY + NOTE_Y;
  lines.push({
    x: PAD_X,
    y: noteY,
    maxWidth: INNER,
    runs: shrinkToFit([{ style: 'note', text: card.footnote, size: SIZE.footnote }], INNER),
  });
  return { width: CARD_WIDTH, height: noteY + NOTE_PAD, dividers, ruleY, lines };
}

// --- Drawing ------------------------------------------------------------------

const escapeXml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }[c]};`);

const CLASS: Record<Style, string> = {
  label: 'l',
  value: 'v',
  words: 'w',
  figure: 'f',
  note: 'n',
};

/** A small, self-contained SVG: no scripts, links, fonts or images. */
export function renderStatsSvg(stats: Stats, theme: StatsTheme): string {
  const { width, height, dividers, ruleY, lines } = layoutStats(stats);
  const { title, desc } = statsSummary(stats);
  const text = lines
    .map(({ x, y, runs }) => {
      const spans = runs
        .map((r) => `<tspan class="${CLASS[r.style]}" font-size="${r.size}">${escapeXml(r.text)}</tspan>`)
        .join('');
      return `<text x="${x}" y="${y}" xml:space="preserve">${spans}</text>`;
    })
    .join('\n');
  const hairlines = dividers
    .map((y) => `<rect x="${PAD_X}" y="${y}" width="${INNER}" height="1" fill="${theme.border}"/>`)
    .join('\n');
  const size = `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"`;

  return `<svg xmlns="http://www.w3.org/2000/svg" ${size} role="img" aria-labelledby="stats-title stats-desc">
<title id="stats-title">${escapeXml(title)}</title>
<desc id="stats-desc">${escapeXml(desc)}</desc>
<style>
text{font-family:${FONT_STACK}}
.w,.n{fill:${theme.muted}}.l,.v,.f{fill:${theme.fg};font-weight:600}.v{letter-spacing:-.02em}
</style>
<rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="6" fill="${theme.bg}" stroke="${theme.border}"/>
${hairlines}
<rect x="1" y="${ruleY}" width="${width - 2}" height="1" fill="${theme.border}"/>
${text}
</svg>
`;
}
