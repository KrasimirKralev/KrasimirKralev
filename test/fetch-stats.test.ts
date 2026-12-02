import { describe, it, expect, vi } from 'vitest';
import {
  contributorRank,
  fetchStats,
  parseSearchPage,
  parseYear,
  summarizeReleases,
  type FetchLike,
  type StatsConfig,
} from '../src/fetch-stats';

const CONFIG: StatsConfig = {
  login: 'octo',
  prompt: 'octo@home:~',
  home: { repo: 'acme/box', label: 'Box' },
  org: { name: 'tools', label: 'Tools' },
  rankRepos: ['tools/alpha', 'tools/beta'],
};

const TOKEN = 'test-token-value';

function items(counts: Record<string, number>): { repository_url: string }[] {
  return Object.entries(counts).flatMap(([repo, n]) =>
    Array.from({ length: n }, () => ({ repository_url: `https://api.github.com/repos/${repo}` })),
  );
}

function people(...entries: [string, number][]): { login: string; contributions: number }[] {
  return entries.map(([login, contributions]) => ({ login, contributions }));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * A contributions collection as GraphQL answers it: GitHub's count, whether each
 * repository with commits is private, and the collection's own count of those
 * repositories (null leaves it out).
 */
function yearResponse(total: number, commits: boolean[], withCommits: number | null = commits.length): unknown {
  return {
    data: {
      user: {
        contributionsCollection: {
          contributionCalendar: { totalContributions: total },
          ...(withCommits === null ? {} : { totalRepositoriesWithContributedCommits: withCommits }),
          commitContributionsByRepository: commits.map((isPrivate) => ({ repository: { isPrivate } })),
        },
      },
    },
  };
}

function release(tag: string, at: string | null, flags: { draft?: boolean; prerelease?: boolean } = {}) {
  return { tag_name: tag, published_at: at, draft: flags.draft ?? false, prerelease: flags.prerelease ?? false };
}

interface GraphQLBody {
  query: string;
  variables: Record<string, unknown>;
}

interface Fake {
  /** Every search result for a query, before paging. */
  search: (q: string) => { total?: number; items: unknown[]; incomplete?: boolean };
  /** Every contributor of a repo, before paging; a Response is returned as is. */
  contributors: (repo: string) => unknown[] | Response;
  /** The answer to a GraphQL request; a Response is returned as is. */
  graphql: (body: GraphQLBody) => unknown;
  /** Every release of a repo, before paging; a Response is returned as is. */
  releases: (repo: string) => unknown[] | Response;
}

/** A stand-in for the GitHub endpoints the stats use, with real paging. */
function fakeGitHub(fake: Fake): FetchLike & { calls: string[]; headers: Headers[]; bodies: GraphQLBody[] } {
  const calls: string[] = [];
  const headers: Headers[] = [];
  const bodies: GraphQLBody[] = [];
  const impl = (async (input: string, init?: RequestInit) => {
    calls.push(input);
    headers.push(new Headers(init?.headers));
    const url = new URL(input);
    const page = Number(url.searchParams.get('page') ?? '1');
    const perPage = Number(url.searchParams.get('per_page') ?? '30');
    const slice = (all: unknown[]) => all.slice((page - 1) * perPage, page * perPage);

    if (url.pathname === '/graphql' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as GraphQLBody;
      bodies.push(body);
      const answer = fake.graphql(body);
      return answer instanceof Response ? answer : json(answer);
    }
    if (url.pathname === '/search/issues') {
      const result = fake.search(url.searchParams.get('q') ?? '');
      return json({
        total_count: result.total ?? result.items.length,
        incomplete_results: result.incomplete ?? false,
        items: slice(result.items),
      });
    }
    const repoList = /^\/repos\/([^/]+\/[^/]+)\/(contributors|releases)$/.exec(url.pathname);
    if (repoList) {
      const result = repoList[2] === 'contributors' ? fake.contributors(repoList[1]!) : fake.releases(repoList[1]!);
      return result instanceof Response ? result : json(slice(result));
    }
    return json({ message: 'Not Found' }, 404);
  }) as FetchLike & { calls: string[]; headers: Headers[]; bodies: GraphQLBody[] };
  impl.calls = calls;
  impl.headers = headers;
  impl.bodies = bodies;
  return impl;
}

/**
 * The happy path: in the home repo 5 PRs opened and 3 merged; across the org
 * 120 opened and 105 merged in 3 repos; a year with public and private work.
 */
const HAPPY: Fake = {
  search: (q) => {
    // The year's PRs: one public search, a PR opened against a fork included.
    if (q.includes('created:')) return { items: items({ 'tools/alpha': 50, 'octo/box-fork': 7 }) };
    const isMerged = q.includes('is:merged');
    if (q.includes('repo:acme/box')) return { items: items({ 'acme/box': isMerged ? 3 : 5 }) };
    return isMerged
      ? { items: items({ 'tools/alpha': 60, 'tools/beta': 40, 'tools/gamma': 5 }) }
      : { items: items({ 'tools/alpha': 70, 'tools/beta': 45, 'tools/gamma': 5 }) };
  },
  contributors: (repo) => {
    if (repo === 'acme/box') return people(['octo', 900], ['ann', 40]);
    if (repo === 'tools/alpha') {
      // 103 contributors, so the list spans two pages; octo is tied for 2nd.
      const others = Array.from({ length: 100 }, (_, i) => [`dev${i}`, 1] as [string, number]);
      return people(['lead', 500], ['ann', 30], ['OCTO', 30], ...others);
    }
    return people(['lead', 50], ['ann', 9], ['octo', 2]);
  },
  graphql: () => yearResponse(500, [false, true, false, false]),
  releases: () => [
    release('v1.2.0', '2026-09-30T10:00:00Z'),
    release('v1.3.0-rc.1', '2026-10-05T08:00:00Z', { prerelease: true }),
    release('v2.0.0', null, { draft: true }),
    release('v1.0.0', '2026-03-03T14:57:05Z'),
  ],
};

describe('contributorRank', () => {
  it('ranks by commits, ties sharing the better rank, out of everyone listed', () => {
    const list = people(['a', 10], ['b', 8], ['octo', 8], ['c', 2]);
    expect(contributorRank(list, 'octo')).toEqual({ rank: 2, of: 4 });
  });

  it('matches the login case-insensitively', () => {
    expect(contributorRank(people(['Octo', 3]), 'octo')).toEqual({ rank: 1, of: 1 });
  });

  it('returns null when the user is not in the list', () => {
    expect(contributorRank(people(['a', 1]), 'octo')).toBeNull();
  });

  it('throws on a response that is not a list', () => {
    expect(() => contributorRank({ message: 'Not Found' }, 'octo')).toThrow(/not a list/);
  });
});

describe('parseSearchPage', () => {
  it('reads the total and the repo of every item', () => {
    const page = parseSearchPage(
      { total_count: 2, incomplete_results: false, items: items({ 'a/x': 1, 'b/y': 1 }) },
      'q',
    );
    expect(page).toEqual({ total: 2, repos: ['a/x', 'b/y'] });
  });

  it('refuses incomplete results instead of publishing a low count', () => {
    expect(() =>
      parseSearchPage({ total_count: 5, incomplete_results: true, items: [] }, 'q'),
    ).toThrow(/incomplete/);
  });

  it('throws on an unexpected shape', () => {
    expect(() => parseSearchPage({ message: 'Bad credentials' }, 'q')).toThrow(/Unexpected/);
  });
});

describe('parseYear', () => {
  it('counts public repositories with commits, and takes GitHub’s contribution count', () => {
    expect(parseYear(yearResponse(5061, [false, true, true, false]), 2026)).toEqual({
      year: 2026,
      contributions: 5061,
      repositories: 2,
    });
  });

  it('counts a quiet year as zero', () => {
    expect(parseYear(yearResponse(0, []), 2027)).toEqual({ year: 2027, contributions: 0, repositories: 0 });
  });

  it('accepts a complete list of exactly 100 repositories', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i % 5 === 0);
    expect(parseYear(yearResponse(900, hundred, 100), 2026).repositories).toBe(80);
  });

  it('refuses a list of 100 that the collection says was cut short', () => {
    const hundred = Array.from({ length: 100 }, () => false);
    expect(() => parseYear(yearResponse(900, hundred, 120), 2026)).toThrow(/cut short/);
  });

  it('refuses a list of 100 whose completeness it cannot establish', () => {
    const hundred = Array.from({ length: 100 }, () => false);
    expect(() => parseYear(yearResponse(900, hundred, null), 2026)).toThrow(/cut short/);
  });

  it('trusts a list below the cap, whatever the collection’s own count says', () => {
    // Below the cap nothing can have been cut; the count may also take in
    // repositories the token cannot see.
    const listed = Array.from({ length: 24 }, () => false);
    expect(parseYear(yearResponse(900, listed, 37), 2026).repositories).toBe(24);
  });

  it('throws on an unknown user or an unexpected shape', () => {
    expect(() => parseYear({ data: { user: null } }, 2026)).toThrow(/Unexpected contributions/);
    const noVisibility = yearResponse(1, [false]) as any;
    delete noVisibility.data.user.contributionsCollection.commitContributionsByRepository[0].repository.isPrivate;
    expect(() => parseYear(noVisibility, 2026)).toThrow(/visibility/);
  });
});

describe('summarizeReleases', () => {
  it('counts published releases, pre-releases too, and names the newest that is not a pre-release', () => {
    expect(summarizeReleases(HAPPY.releases('acme/box'), 'acme/box')).toEqual({
      count: 3,
      latest: { tag: 'v1.2.0', date: '2026-09-30' },
      first: '2026-03-03',
    });
  });

  it('has nothing to show for no releases, or for drafts only', () => {
    const none = { count: 0, latest: null, first: null };
    expect(summarizeReleases([], 'acme/box')).toEqual(none);
    expect(summarizeReleases([release('v1.0.0', null, { draft: true })], 'acme/box')).toEqual(none);
  });

  it('counts a single release once', () => {
    expect(summarizeReleases([release('v0.1.0', '2026-05-01T09:00:00Z')], 'acme/box')).toEqual({
      count: 1,
      latest: { tag: 'v0.1.0', date: '2026-05-01' },
      first: '2026-05-01',
    });
  });

  it('refuses a published release without a boolean pre-release flag', () => {
    const noFlag = { tag_name: 'v1.0.0', published_at: '2026-05-01T09:00:00Z', draft: false };
    expect(() => summarizeReleases([noFlag], 'acme/box')).toThrow(/pre-release flag/);
    expect(() => summarizeReleases([{ ...noFlag, prerelease: 'no' }], 'acme/box')).toThrow(/pre-release flag/);
  });

  it('does not ask a draft for its pre-release flag, as drafts are left out', () => {
    const draft = { tag_name: 'v2.0.0', published_at: null, draft: true };
    expect(summarizeReleases([draft], 'acme/box')).toEqual({ count: 0, latest: null, first: null });
  });

  it('throws on a release it cannot read', () => {
    expect(() => summarizeReleases({ message: 'Not Found' }, 'acme/box')).toThrow(/not a list/);
    expect(() => summarizeReleases([{ tag_name: 'v1' }], 'acme/box')).toThrow(/draft flag/);
    expect(() => summarizeReleases([release('v1', null)], 'acme/box')).toThrow(/no tag or no date/);
  });
});

describe('fetchStats', () => {
  it('counts the year, PRs opened and merged, repos, ranks and releases, from the live APIs', async () => {
    const fetch = fakeGitHub(HAPPY);
    const warn = vi.fn();
    const stats = await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12', warn });

    expect(stats).toEqual({
      prompt: 'octo@home:~',
      date: '2026-10-12',
      thisYear: { year: 2026, contributions: 500, pullRequests: 57, repositories: 3 },
      home: {
        label: 'Box',
        repo: 'acme/box',
        opened: 5,
        merged: 3,
        rank: { repo: 'acme/box', rank: 1, of: 2 },
        releases: { count: 3, latest: { tag: 'v1.2.0', date: '2026-09-30' }, first: '2026-03-03' },
      },
      org: { label: 'Tools', name: 'tools', opened: 120, merged: 105, repos: 3 },
      ranks: [
        { repo: 'tools/alpha', rank: 2, of: 103 },
        { repo: 'tools/beta', rank: 3, of: 3 },
      ],
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('asks the search API for public PRs only, opened and merged, scoped to the repo and the org', async () => {
    const fetch = fakeGitHub(HAPPY);
    await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' });
    const queries = fetch.calls
      .map((u) => new URL(u))
      .filter((u) => u.pathname === '/search/issues')
      .map((u) => u.searchParams.get('q'));

    expect(queries).toContain('is:pr is:merged is:public author:octo repo:acme/box');
    expect(queries).toContain('is:pr is:public author:octo repo:acme/box');
    expect(queries).toContain('is:pr is:merged is:public author:octo org:tools');
    expect(queries).toContain('is:pr is:public author:octo org:tools');
    expect(queries.every((q) => q?.includes('is:public'))).toBe(true);
    // 105 merged org results at 100 a page: two pages, and nothing more.
    expect(queries.filter((q) => q === 'is:pr is:merged is:public author:octo org:tools')).toHaveLength(2);
    // Merged is counted before opened, so a PR merging in between is in both.
    expect(queries.indexOf('is:pr is:merged is:public author:octo repo:acme/box')).toBeLessThan(
      queries.indexOf('is:pr is:public author:octo repo:acme/box'),
    );
  });

  it('asks GraphQL for the year so far, from 1 January to the day of the count', async () => {
    const fetch = fakeGitHub(HAPPY);
    await fetchStats(CONFIG, TOKEN, { fetch, date: '2027-01-01' });
    expect(fetch.bodies).toHaveLength(1);
    expect(fetch.bodies[0]!.variables).toEqual({
      login: 'octo',
      from: '2027-01-01T00:00:00Z',
      to: '2027-01-01T23:59:59Z',
    });
    // Visibility and counts only: no repository is ever named in the answer.
    expect(fetch.bodies[0]!.query).not.toMatch(/name/i);
  });

  it('counts the year’s PRs with one public search, on the same UTC boundary as the contributions', async () => {
    const fetch = fakeGitHub(HAPPY);
    const stats = await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' });
    const queries = fetch.calls
      .map((u) => new URL(u))
      .filter((u) => u.pathname === '/search/issues')
      .map((u) => u.searchParams.get('q'));

    expect(queries).toContain(
      'is:pr is:public author:octo created:2026-01-01T00:00:00+00:00..2026-10-12T23:59:59+00:00',
    );
    expect(fetch.bodies[0]!.variables).toMatchObject({ from: '2026-01-01T00:00:00Z', to: '2026-10-12T23:59:59Z' });
    expect(stats.thisYear.pullRequests).toBe(57);
  });

  it('fails when the search for the year’s PRs is incomplete', async () => {
    const fetch = fakeGitHub({
      ...HAPPY,
      search: (q) => (q.includes('created:') ? { items: [], total: 9, incomplete: true } : HAPPY.search(q)),
    });
    await expect(fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' })).rejects.toThrow(/incomplete/);
  });

  it('pages through every release', async () => {
    const many = Array.from({ length: 130 }, (_, i) =>
      release(`v1.${i}.0`, `2026-${String(1 + Math.floor(i / 12)).padStart(2, '0')}-15T00:00:00Z`),
    );
    const fetch = fakeGitHub({ ...HAPPY, releases: () => many });
    const stats = await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-12-02' });
    expect(stats.home.releases.count).toBe(130);
    expect(fetch.calls.filter((u) => new URL(u).pathname.endsWith('/releases'))).toHaveLength(2);
  });

  it('sends the token as a bearer header', async () => {
    const fetch = fakeGitHub(HAPPY);
    await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' });
    expect(fetch.headers.every((h) => h.get('authorization')?.toLowerCase() === `bearer ${TOKEN}`)).toBe(
      true,
    );
  });

  it('leaves out a rank, with a warning, when the user is not a listed contributor', async () => {
    const fetch = fakeGitHub({
      ...HAPPY,
      contributors: (repo) => (repo === 'tools/beta' ? people(['lead', 50]) : HAPPY.contributors(repo)),
    });
    const warn = vi.fn();
    const stats = await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12', warn });

    expect(stats.ranks.map((r) => r.repo)).toEqual(['tools/alpha']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('tools/beta'));
  });

  it('treats an empty repo (204 No Content) as having no contributors', async () => {
    const fetch = fakeGitHub({
      ...HAPPY,
      contributors: (repo) =>
        repo === 'tools/beta' ? new Response(null, { status: 204 }) : HAPPY.contributors(repo),
    });
    const stats = await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12', warn: () => {} });
    expect(stats.ranks.map((r) => r.repo)).toEqual(['tools/alpha']);
  });

  it('fails on an API error, naming the status and never the token', async () => {
    const fetch = fakeGitHub({
      ...HAPPY,
      contributors: () => json({ message: 'Server Error' }, 502),
    });
    const error = await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' }).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String(error.message)).toMatch(/502/);
    expect(String(error.message)).not.toContain(TOKEN);
  });

  it('fails when GraphQL fails, over HTTP or with errors in a 200', async () => {
    for (const answer of [
      json({ message: 'Bad gateway' }, 502),
      json({ errors: [{ message: 'Something went wrong' }] }),
      json({ data: { user: null } }),
    ]) {
      const fetch = fakeGitHub({ ...HAPPY, graphql: () => answer.clone() });
      const error = await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' }).catch((e) => e);
      expect(error).toBeInstanceOf(Error);
      expect(String(error.message)).toMatch(/502|Something went wrong|Unexpected contributions/);
      expect(String(error.message)).not.toContain(TOKEN);
    }
  });

  it('fails when the releases cannot be listed', async () => {
    const fetch = fakeGitHub({ ...HAPPY, releases: () => json({ message: 'Server Error' }, 500) });
    await expect(fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' })).rejects.toThrow(/500/);
  });

  it('draws no release line, without failing, when the repo has no published release', async () => {
    const fetch = fakeGitHub({ ...HAPPY, releases: () => [release('v1.0.0', null, { draft: true })] });
    const stats = await fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' });
    expect(stats.home.releases).toEqual({ count: 0, latest: null, first: null });
  });

  it('refuses counts where fewer PRs were opened than merged', async () => {
    const fetch = fakeGitHub({
      ...HAPPY,
      search: (q) =>
        q.includes('repo:acme/box') && !q.includes('is:merged')
          ? { items: items({ 'acme/box': 2 }) }
          : HAPPY.search(q),
    });
    await expect(fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' })).rejects.toThrow(
      /2 PRs opened.*3 merged/,
    );
  });

  it('refuses a date that is not YYYY-MM-DD', async () => {
    const fetch = fakeGitHub(HAPPY);
    await expect(fetchStats(CONFIG, TOKEN, { fetch, date: '12/10/2026' })).rejects.toThrow(/YYYY-MM-DD/);
    expect(fetch.calls).toHaveLength(0);
  });

  it('fails when the search results are incomplete', async () => {
    const fetch = fakeGitHub({ ...HAPPY, search: () => ({ items: [], total: 9, incomplete: true }) });
    await expect(fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' })).rejects.toThrow(
      /incomplete/,
    );
  });

  it('fails when the org has more merged PRs than the search API can list', async () => {
    const fetch = fakeGitHub({
      ...HAPPY,
      search: (q) => (q.includes('org:') ? { items: [], total: 1001 } : HAPPY.search(q)),
    });
    await expect(fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' })).rejects.toThrow(
      /1,000/,
    );
  });

  it('refuses a zero from search when the contributors API shows the user there', async () => {
    // What a token that cannot see search results looks like: a 200 with nothing in it.
    const fetch = fakeGitHub({ ...HAPPY, search: () => ({ items: [] }) });
    await expect(fetchStats(CONFIG, TOKEN, { fetch, date: '2026-10-12' })).rejects.toThrow(
      /refusing/i,
    );
  });
});
