import { describe, it, expect } from 'vitest';
import type { Rank, Stats } from '../src/fetch-stats';
import {
  CARD_WIDTH,
  COLUMNS,
  estimateWidth,
  formatDate,
  layoutStats,
  lineWidth,
  renderStatsSvg,
  sinceMonth,
  statsCard,
  statsSummary,
  STATS_DARK,
  STATS_LIGHT,
  type Group,
  type Line,
  type Piece,
  type StatsTheme,
} from '../src/render-stats';

/** ClawBox past 1,000 PRs: its four-digit counts must still fit at full size. */
const STATS: Stats = {
  prompt: 'krasi@plovdiv:~',
  date: '2026-10-12',
  thisYear: { year: 2026, contributions: 4321, pullRequests: 876, repositories: 21 },
  home: {
    label: 'ClawBox',
    repo: 'ID-Robots/clawbox',
    opened: 1300,
    merged: 1234,
    rank: { repo: 'ID-Robots/clawbox', rank: 1, of: 11 },
    releases: { count: 25, latest: { tag: 'v4.2.0', date: '2026-10-01' }, first: '2026-03-03' },
  },
  org: { label: 'OpenClaw', name: 'openclaw', opened: 60, merged: 41, repos: 7 },
  ranks: [
    { repo: 'openclaw/mcporter', rank: 5, of: 48 },
    { repo: 'openclaw/lobster', rank: 4, of: 17 },
  ],
};

/** Big numbers and long names: what the card must survive without a collision. */
const STRESS: Stats = {
  ...STATS,
  date: '2027-01-01',
  thisYear: { year: 2027, contributions: 123456, pullRequests: 23456, repositories: 1234 },
  home: {
    ...STATS.home,
    opened: 12345,
    merged: 12000,
    rank: { repo: 'ID-Robots/clawbox', rank: 12, of: 1234 },
    releases: { count: 1234, latest: { tag: 'v10.20.300-hotfix.1', date: '2026-12-31' }, first: '2026-03-03' },
  },
  org: { ...STATS.org, opened: 1000, merged: 999, repos: 123 },
  ranks: [
    { repo: 'openclaw/a-much-longer-repository-name', rank: 12, of: 1234 },
    { repo: 'NousResearch/hermes-agent', rank: 3, of: 19 },
    { repo: 'openclaw/lobster', rank: 1, of: 1 },
  ],
};

/** No ClawBox rank, no OpenClaw ranks, nothing released. */
const BARE: Stats = {
  ...STATS,
  home: { ...STATS.home, rank: null, releases: { count: 0, latest: null, first: null } },
  ranks: [],
};

const text = (pieces: Piece[]) => pieces.map((p) => (typeof p === 'string' ? p : p.figure)).join('');

/** A group as a reader sees it: the label, each tile's lines, then the lines under them. */
const read = (group: Group) => ({
  label: group.label,
  tiles: group.tiles.map((tile) => [tile.value, ...tile.captions.map(text)]),
  notes: group.notes.map((note) => text(note.pieces)),
});

const lineText = (line: Line) => line.runs.map((r) => r.text).join('');

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e] ?? '');

/** The visible text of an SVG, one entry per <text> element. */
const visible = (svg: string) =>
  [...svg.matchAll(/<text [^>]*>(.*?)<\/text>/g)].map(([, inner]) =>
    decode((inner ?? '').replace(/<[^>]+>/g, '')),
  );

/** WCAG 2 contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const ranks = (n: number): Rank[] =>
  Array.from({ length: n }, (_, i) => ({ repo: `openclaw/repo-${i}`, rank: i + 2, of: 40 + i }));

describe('statsCard', () => {
  it('leads with the year so far, then ClawBox and OpenClaw, every number from the data', () => {
    const card = statsCard(STATS);
    expect(card.rows.map((row) => row.map(read))).toEqual([
      [
        {
          label: '2026 so far',
          tiles: [
            ['4,321', 'contributions'],
            ['876', 'PRs opened in public repos'],
            ['21', 'public repos', 'with commits'],
          ],
          notes: [],
        },
      ],
      [
        {
          label: 'ClawBox',
          tiles: [
            ['1,300', 'PRs opened'],
            ['1,234', 'merged'],
          ],
          notes: ['#1 of 11 contributors'],
        },
        {
          label: 'OpenClaw',
          tiles: [
            ['60', 'PRs opened'],
            ['41', 'merged'],
            ['7', 'repositories'],
          ],
          notes: ['#5 of 48 contributors in openclaw/mcporter', '#4 of 17 contributors in openclaw/lobster'],
        },
      ],
    ]);
    expect(text(card.shipping!)).toBe('ClawBox v4.2.0, released 1 Oct 2026 · 25 releases since March');
    expect(card.footnote).toBe('Recounted daily from the GitHub API · as of 12 Oct 2026');
  });

  it('names the year it counts from the data, and gives an earlier year to the first release', () => {
    const card = statsCard({ ...STATS, date: '2027-01-01', thisYear: { ...STATS.thisYear, year: 2027 } });
    expect(card.rows[0]![0]!.label).toBe('2027 so far');
    expect(text(card.shipping!)).toMatch(/· 25 releases since March 2026$/);
  });

  it('stands the year’s figures over ClawBox’s opened, OpenClaw’s opened and the repositories', () => {
    const columns = statsCard(STATS).rows.map((row) => row.flatMap((g) => g.tiles.map((t) => t.column)));
    expect(columns).toEqual([
      [0, 2, 4],
      [0, 1, 2, 3, 4],
    ]);
    expect(Math.max(...columns.flat())).toBeLessThan(COLUMNS);
  });

  it('sets the ClawBox rank as a figure and keeps the OpenClaw ranks quiet', () => {
    const [home, org] = statsCard(STATS).rows[1]!;
    expect(home!.notes).toEqual([{ quiet: false, pieces: [{ figure: '#1 of 11' }, ' contributors'] }]);
    expect(org!.notes.every((n) => n.quiet && n.pieces.every((p) => typeof p === 'string'))).toBe(true);
  });

  it('uses the singular for one', () => {
    const one: Stats = {
      ...STATS,
      thisYear: { year: 2026, contributions: 1, pullRequests: 1, repositories: 1 },
      home: {
        ...STATS.home,
        opened: 1,
        merged: 1,
        rank: { repo: 'ID-Robots/clawbox', rank: 1, of: 1 },
        releases: { count: 1, latest: { tag: 'v0.1.0', date: '2026-05-01' }, first: '2026-05-01' },
      },
      org: { ...STATS.org, opened: 1, merged: 1, repos: 1 },
      ranks: [{ repo: 'openclaw/lobster', rank: 1, of: 1 }],
    };
    const card = statsCard(one);
    expect(card.rows.map((row) => row.map(read))).toEqual([
      [
        {
          label: '2026 so far',
          tiles: [
            ['1', 'contribution'],
            ['1', 'PR opened in public repos'],
            ['1', 'public repo', 'with commits'],
          ],
          notes: [],
        },
      ],
      [
        { label: 'ClawBox', tiles: [['1', 'PR opened'], ['1', 'merged']], notes: ['#1 of 1 contributor'] },
        {
          label: 'OpenClaw',
          tiles: [['1', 'PR opened'], ['1', 'merged'], ['1', 'repository']],
          notes: ['#1 of 1 contributor in openclaw/lobster'],
        },
      ],
    ]);
    expect(text(card.shipping!)).toBe('ClawBox v0.1.0, released 1 May 2026 · 1 release since May');
  });

  it('leaves out what it does not have: the ClawBox rank, the OpenClaw ranks, the release line', () => {
    const card = statsCard(BARE);
    expect(card.rows[1]!.map((g) => g.notes)).toEqual([[], []]);
    expect(card.shipping).toBeNull();
  });

  it('draws no release line when nothing but pre-releases is out', () => {
    const card = statsCard({
      ...STATS,
      home: { ...STATS.home, releases: { count: 2, latest: null, first: '2026-03-03' } },
    });
    expect(card.shipping).toBeNull();
  });

  it('gives each OpenClaw rank a quiet line of its own, however many there are', () => {
    for (const n of [0, 1, 2, 5]) {
      const org = statsCard({ ...STATS, ranks: ranks(n) }).rows[1]![1]!;
      expect(org.notes).toHaveLength(n);
    }
  });
});

describe('formatDate', () => {
  it('writes the day, the short month and the year', () => {
    expect(formatDate('2026-12-02')).toBe('2 Dec 2026');
    expect(formatDate('2027-01-31')).toBe('31 Jan 2027');
  });

  it('leaves anything that is not a YYYY-MM-DD date as it is', () => {
    for (const odd of ['2026-13-01', '2026-12-00', '2 Dec 2026', '']) {
      expect(formatDate(odd)).toBe(odd);
    }
  });
});

describe('sinceMonth', () => {
  it('names the month alone in the year the card counts, and adds the year otherwise', () => {
    expect(sinceMonth('2026-03-03', '2026-12-02')).toBe('March');
    expect(sinceMonth('2026-03-03', '2027-01-01')).toBe('March 2026');
  });

  it('leaves a day it cannot read as it is', () => {
    expect(sinceMonth('sometime', '2026-12-02')).toBe('sometime');
  });
});

describe('statsSummary', () => {
  it('carries the year so far in the title, and the projects, the release and the date in the description', () => {
    expect(statsSummary(STATS)).toEqual({
      title:
        '2026 so far: 4,321 contributions, 876 PRs opened in public repositories, ' +
        'commits in 21 public repositories',
      desc:
        'ClawBox: 1,300 PRs opened, 1,234 merged, #1 of 11 contributors. ' +
        'OpenClaw: 60 PRs opened, 41 merged across 7 repositories; ' +
        '#5 of 48 contributors in openclaw/mcporter, #4 of 17 contributors in openclaw/lobster. ' +
        'Now shipping ClawBox v4.2.0, released 1 Oct 2026; 25 releases since March. ' +
        'Recounted daily from the GitHub API, as of 12 Oct 2026.',
    });
  });

  it('says only what there is', () => {
    expect(statsSummary(BARE).desc).toBe(
      'ClawBox: 1,300 PRs opened, 1,234 merged. OpenClaw: 60 PRs opened, 41 merged across 7 repositories. ' +
        'Recounted daily from the GitHub API, as of 12 Oct 2026.',
    );
  });
});

describe('estimateWidth', () => {
  // Widths at 100px in DejaVu Sans, the widest common fallback, measured in Chrome.
  const DEJAVU: [text: string, strong: boolean, px: number][] = [
    ['openclaw/mcporter', false, 969.1],
    ['NousResearch/hermes-agent', false, 1444.1],
    ['across 7 repositories', false, 1035.7],
    [' contributors', false, 639.9],
    [' of 1,234', false, 446.3],
    ['Recounted daily from the GitHub API · as of 12 Oct 2026', false, 2820.6],
    ['MW…', false, 285.2],
    ['726', true, 208.8],
    ['12,345', true, 385.9],
    ['#12', true, 223.0],
    ['#12 of 1,234', true, 721.1],
    ['MW', true, 209.9],
  ];

  it('budgets at least the room the widest common fallback font needs', () => {
    for (const [sample, strong, px] of DEJAVU) {
      expect(estimateWidth(sample, 100, strong), sample).toBeGreaterThanOrEqual(px);
    }
  });

  it('grows with the font size', () => {
    expect(estimateWidth('726', 40, true)).toBeCloseTo(estimateWidth('726', 100, true) * 0.4);
  });
});

describe('layoutStats', () => {
  const find = (lines: Line[], wanted: string) => {
    const line = lines.find((l) => lineText(l) === wanted);
    if (!line) throw new Error(`No line reads "${wanted}".`);
    return line;
  };
  const valueSizes = (lines: Line[], values: string[]) =>
    values.map((v) => find(lines, v).runs[0]!.size);

  it('is as wide as a profile README column, whatever the data', () => {
    expect(CARD_WIDTH).toBe(846);
    for (const stats of [STATS, STRESS, BARE]) expect(layoutStats(stats).width).toBe(CARD_WIDTH);
  });

  it('lines the year’s figures up over ClawBox’s opened, OpenClaw’s opened and the repository count', () => {
    const { lines } = layoutStats(STATS);
    expect(find(lines, '4,321').x).toBe(find(lines, '1,300').x);
    expect(find(lines, '876').x).toBe(find(lines, '60').x);
    expect(find(lines, '21').x).toBe(find(lines, '7').x);
    expect(find(lines, 'OpenClaw').x).toBe(find(lines, '60').x);
  });

  it('sets ClawBox’s four-digit counts at full size, and every figure of a row at one size', () => {
    const full = layoutStats(STATS).lines;
    expect(new Set(valueSizes(full, ['4,321', '876', '21', '1,300', '1,234', '60', '41', '7']))).toEqual(
      new Set([40]),
    );
    const squeezed = layoutStats(STRESS).lines;
    const projects = valueSizes(squeezed, ['12,345', '12,000', '1,000', '999', '123']);
    expect(new Set(projects).size).toBe(1);
    expect(projects[0]).toBeLessThan(40);
  });

  it('keeps every line inside its tile, even with big numbers and long names in the widest font', () => {
    for (const stats of [STATS, STRESS, BARE]) {
      const { lines, width } = layoutStats(stats);
      const left = Math.min(...lines.map((l) => l.x));
      const rows = new Map<number, Line[]>();
      for (const line of lines) {
        expect(lineWidth(line.runs), lineText(line)).toBeLessThanOrEqual(line.maxWidth);
        rows.set(line.y, [...(rows.get(line.y) ?? []), line]);
      }
      for (const row of rows.values()) {
        const sorted = [...row].sort((a, b) => a.x - b.x);
        sorted.slice(1).forEach((next, i) => {
          expect(sorted[i]!.x + sorted[i]!.maxWidth).toBeLessThan(next.x);
        });
        const last = sorted[sorted.length - 1]!;
        // The right margin is at least the left one.
        expect(last.x + last.maxWidth).toBeLessThanOrEqual(width - left);
      }
    }
  });

  it('puts a hairline between sections, and none where the release line is missing', () => {
    expect(layoutStats(STATS).dividers).toHaveLength(2);
    expect(layoutStats(BARE).dividers).toHaveLength(1);
  });

  it('grows with each OpenClaw rank and shrinks without a release line', () => {
    const height = (stats: Stats) => layoutStats(stats).height;
    expect(height({ ...STATS, ranks: ranks(5) })).toBeGreaterThan(height(STATS));
    expect(height({ ...STATS, home: { ...STATS.home, releases: BARE.home.releases } })).toBeLessThan(
      height(STATS),
    );
  });

  it('shortens a label that cannot fit, never a number', () => {
    const label = 'An Organisation With A Truly Remarkable Name That Goes On And On And On';
    const texts = layoutStats({ ...STRESS, org: { ...STRESS.org, label } }).lines.map(lineText);
    expect(texts).toEqual(
      expect.arrayContaining(['123,456', '23,456', '1,234', '12,345', '12,000', '1,000', '999', '123']),
    );
    expect(texts).toContain('#12 of 1,234 contributors');
    expect(texts.find((t) => t.startsWith('An Organisation'))).toMatch(/^An Organisation[^…]*…$/);
  });
});

describe('renderStatsSvg', () => {
  it('paints GitHub’s own canvas, border and inks for each theme, with the same text in both', () => {
    const light = renderStatsSvg(STATS, STATS_LIGHT);
    const dark = renderStatsSvg(STATS, STATS_DARK);
    expect(light).toContain('fill="#ffffff" stroke="#d1d9e0"');
    expect(dark).toContain('fill="#0d1117" stroke="#3d444d"');
    for (const [svg, theme] of [
      [light, STATS_LIGHT],
      [dark, STATS_DARK],
    ] as [string, StatsTheme][]) {
      expect(svg).toContain(`fill:${theme.fg}`);
      expect(svg).toContain(`fill:${theme.muted}`);
    }
    expect(visible(light)).toEqual(visible(dark));
  });

  it('keeps even the quiet text at WCAG AA contrast on its background', () => {
    for (const theme of [STATS_LIGHT, STATS_DARK]) {
      expect(contrast(theme.muted, theme.bg), theme.name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.fg, theme.bg), theme.name).toBeGreaterThanOrEqual(7);
    }
  });

  it('shows every number, the ranks, the release line and the date, labels before the figures', () => {
    expect(visible(renderStatsSvg(STATS, STATS_DARK))).toEqual([
      '2026 so far',
      '4,321',
      'contributions',
      '876',
      'PRs opened in public repos',
      '21',
      'public repos',
      'with commits',
      'ClawBox',
      'OpenClaw',
      '1,300',
      'PRs opened',
      '1,234',
      'merged',
      '60',
      'PRs opened',
      '41',
      'merged',
      '7',
      'repositories',
      '#1 of 11 contributors',
      '#5 of 48 contributors in openclaw/mcporter',
      '#4 of 17 contributors in openclaw/lobster',
      'Now shipping   ClawBox v4.2.0, released 1 Oct 2026 · 25 releases since March',
      'Recounted daily from the GitHub API · as of 12 Oct 2026',
    ]);
  });

  it('sets labels and figures heavier in the strong ink, and the OpenClaw ranks small and grey', () => {
    const svg = renderStatsSvg(STATS, STATS_LIGHT);
    expect(svg).toContain('<tspan class="v" font-size="40">1,300</tspan>');
    expect(svg).toContain('<tspan class="l" font-size="14">2026 so far</tspan>');
    expect(svg).toContain(
      '<tspan class="f" font-size="14">#1 of 11</tspan><tspan class="w" font-size="14"> contributors</tspan>',
    );
    expect(svg).toContain('<tspan class="w" font-size="13">#5 of 48 contributors in openclaw/mcporter</tspan>');
    expect(svg).toContain(`.l,.v,.f{fill:${STATS_LIGHT.fg};font-weight:600}`);
  });

  it('has a size that matches its viewBox, and one text element per line of the layout', () => {
    const svg = renderStatsSvg(STATS, STATS_LIGHT);
    const { width, height, lines } = layoutStats(STATS);
    expect(svg).toContain(`width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"`);
    expect(svg.match(/<text /g)).toHaveLength(lines.length);
  });

  it('names itself for screen readers with a title and a description that carry the numbers', () => {
    const svg = renderStatsSvg(STATS, STATS_DARK);
    const { title, desc } = statsSummary(STATS);
    expect(svg).toContain('role="img" aria-labelledby="stats-title stats-desc"');
    expect(svg).toContain(`<title id="stats-title">${title}</title>`);
    expect(svg).toContain(`<desc id="stats-desc">${desc}</desc>`);
  });

  it('escapes markup in labels, repo names and release tags: in the text, the title and the description', () => {
    const marked: Stats = {
      ...STATS,
      home: {
        ...STATS.home,
        releases: { ...STATS.home.releases, latest: { tag: 'v1<b>&', date: '2026-10-01' } },
      },
      org: { ...STATS.org, label: 'A&B <i>' },
      ranks: [{ repo: 'x/<script>', rank: 1, of: 2 }],
    };
    const svg = renderStatsSvg(marked, STATS_LIGHT);
    expect(svg).not.toMatch(/<i>|<b>|<script/);
    expect(/<desc[^>]*>([^<]*)<\/desc>/.exec(svg)?.[1]).toContain('A&amp;B &lt;i&gt;');
    expect(/<desc[^>]*>([^<]*)<\/desc>/.exec(svg)?.[1]).toContain('x/&lt;script&gt;');
    expect(/<desc[^>]*>([^<]*)<\/desc>/.exec(svg)?.[1]).toContain('v1&lt;b&gt;&amp;');
    const shown = visible(svg);
    expect(shown).toContain('A&B <i>');
    expect(shown.some((t) => t.includes('x/<script>'))).toBe(true);
    expect(shown.some((t) => t.includes('ClawBox v1<b>&'))).toBe(true);
  });

  it('sets its text in the system font stack, as an image cannot load a web font', () => {
    const svg = renderStatsSvg(STATS, STATS_LIGHT);
    expect(svg).toContain(
      "text{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif}",
    );
    expect(svg).not.toMatch(/@font-face/);
  });

  it('is self-contained: no scripts, links or external resources', () => {
    const svg = renderStatsSvg(STATS, STATS_LIGHT);
    expect(svg).not.toMatch(/<script|<image|<a |href=|url\(|@import|foreignObject/i);
  });
});
