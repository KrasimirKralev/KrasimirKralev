/**
 * Live profile stats, counted at build time so the README never carries a
 * number that has gone stale: the year so far from the GraphQL contributions
 * collection, PRs opened and merged from the search API, contributor ranks from
 * the contributors API and the home repo's releases from the releases API.
 *
 * The Action counts with its own token, which sees public data only, so every
 * count is public by construction: searches name a public repo or org, or say
 * is:public, and the year's repositories keep public repositories only. The
 * one exception is GitHub's own contribution count; see YearStats.
 */

import { graphql, type FetchLike } from './fetch-contributions';

export type { FetchLike };

export interface StatsConfig {
  login: string;
  /** The shell prompt the old terminal-style card drew; kept in the data, not drawn since the December redesign. */
  prompt: string;
  home: { repo: string; label: string };
  org: { name: string; label: string };
  /** Repos whose contributor rank gets its own line, in this order. */
  rankRepos: string[];
}

/** What the profile shows. Labels and repos only: every number is fetched. */
export const PROFILE_STATS: Omit<StatsConfig, 'login'> = {
  prompt: 'krasi@plovdiv:~',
  home: { repo: 'ID-Robots/clawbox', label: 'ClawBox' },
  org: { name: 'openclaw', label: 'OpenClaw' },
  rankRepos: ['openclaw/mcporter', 'openclaw/lobster'],
};

export interface Rank {
  repo: string;
  rank: number;
  of: number;
}

/** The calendar year so far, 1 January (UTC) to the day of the count. */
export interface YearStats {
  year: number;
  /**
   * GitHub's contribution count, as its calendar shows it to the token's
   * viewer, so it can differ between tokens. A public-only token is expected
   * to get the count the public profile shows, which includes private
   * contributions as plain numbers when the user shares them (inferred from the
   * public calendar page, not tested with such a token).
   */
  contributions: number;
  /** Pull requests opened in public repositories, forks included: one search. */
  pullRequests: number;
  /** Public repositories with commits. */
  repositories: number;
}

export interface Releases {
  /** Published releases: drafts left out, pre-releases counted. */
  count: number;
  /** The newest published release that is not a pre-release. */
  latest: { tag: string; date: string } | null;
  /** The day the first release was published, YYYY-MM-DD. */
  first: string | null;
}

/** Totals only: this is printed to the public Action log and the PR summary. */
export interface Stats {
  prompt: string;
  /** The day the numbers were counted, YYYY-MM-DD (UTC). */
  date: string;
  thisYear: YearStats;
  home: {
    label: string;
    repo: string;
    opened: number;
    merged: number;
    rank: Rank | null;
    releases: Releases;
  };
  org: { label: string; name: string; opened: number; merged: number; repos: number };
  ranks: Rank[];
}

export interface FetchStatsOptions {
  fetch?: FetchLike;
  date?: string;
  warn?: (message: string) => void;
}

const API = 'https://api.github.com';
const PER_PAGE = 100;
/** The search API never returns more than 1,000 results for one query. */
const SEARCH_CAP = 1000;
/** A runaway-paging stop; the contributors API itself stops at a few hundred. */
const MAX_PAGES = 50;
/** The most repositories a contributions list returns; a full list may be cut short. */
const MAX_REPOS = 100;

/**
 * The year so far, in one query: GitHub's count, and the repositories with
 * commits. Asks for each repository's visibility only, never its name, so no
 * private repository is named in the answer.
 */
const YEAR_QUERY = `query($login:String!,$from:DateTime!,$to:DateTime!){
  user(login:$login){
    contributionsCollection(from:$from,to:$to){
      contributionCalendar{ totalContributions }
      totalRepositoriesWithContributedCommits
      commitContributionsByRepository(maxRepositories:${MAX_REPOS}){
        repository{ isPrivate }
      }
    }
  }
}`;

/**
 * The user's rank among a repo's contributors, as GitHub's contributors API
 * lists them (the same list the repo page counts). Ties share the better rank.
 */
export function contributorRank(
  list: unknown,
  login: string,
): { rank: number; of: number } | null {
  if (!Array.isArray(list)) throw new Error('Contributors response is not a list.');
  const commits = (c: any) => Number(c?.contributions) || 0;
  const want = login.toLowerCase();
  const me = list.find((c) => String(c?.login ?? '').toLowerCase() === want);
  if (!me) return null;
  const ahead = list.filter((c) => commits(c) > commits(me)).length;
  return { rank: ahead + 1, of: list.length };
}

/** One page of a PR search: the total and the repo of every item on the page. */
export function parseSearchPage(json: unknown, query: string): { total: number; repos: string[] } {
  const body = json as any;
  if (typeof body?.total_count !== 'number' || !Array.isArray(body?.items)) {
    throw new Error(`Unexpected search response for "${query}".`);
  }
  // A search that timed out answers 200 with partial results; publishing those
  // would show a number lower than the truth.
  if (body.incomplete_results) {
    throw new Error(`The search API returned incomplete results for "${query}"; try again later.`);
  }
  return {
    total: body.total_count,
    repos: body.items.map((item: any) => {
      const match = /\/repos\/([^/]+\/[^/]+)$/.exec(String(item?.repository_url ?? ''));
      if (!match) throw new Error(`A search result for "${query}" has no repository.`);
      return match[1]!;
    }),
  };
}

/**
 * GitHub's count and the public repositories with commits, from a
 * contributions collection; the year's PRs come from a search instead.
 */
export function parseYear(json: unknown, year: number): Omit<YearStats, 'pullRequests'> {
  const collection = (json as any)?.data?.user?.contributionsCollection;
  const total = collection?.contributionCalendar?.totalContributions;
  const commits = collection?.commitContributionsByRepository;
  if (typeof total !== 'number' || !Array.isArray(commits)) {
    throw new Error('Unexpected contributions response (check the login and the token).');
  }
  // The list stops at MAX_REPOS. Below that nothing can have been cut, and the
  // collection's own count may also take in repositories the token cannot see,
  // so it is only asked about a full list: complete if it counts exactly as many.
  const withCommits = collection?.totalRepositoriesWithContributedCommits;
  if (commits.length >= MAX_REPOS && withCommits !== commits.length) {
    throw new Error(
      `The repositories with commits reached the ${MAX_REPOS}-entry limit and may be cut short ` +
        `(the collection counts ${typeof withCommits === 'number' ? withCommits : 'none'}); ` +
        'refusing to publish a low count.',
    );
  }
  const isPublic = (entry: any): boolean => {
    const isPrivate = entry?.repository?.isPrivate;
    if (typeof isPrivate !== 'boolean') throw new Error('A contributions entry has no repository visibility.');
    return !isPrivate;
  };
  return { year, contributions: total, repositories: commits.filter(isPublic).length };
}

/**
 * A repo's releases as the card tells them. Drafts are left out: only a token
 * that can push sees them, so counting them would change the card with the token.
 */
export function summarizeReleases(list: unknown, repo: string): Releases {
  if (!Array.isArray(list)) throw new Error(`Releases response for ${repo} is not a list.`);
  const published = list
    .filter((release: any) => {
      if (typeof release?.draft !== 'boolean') throw new Error(`A release of ${repo} has no draft flag.`);
      return !release.draft;
    })
    .map((release: any) => {
      const at = String(release?.published_at ?? '');
      if (typeof release?.tag_name !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(at)) {
        throw new Error(`A published release of ${repo} has no tag or no date.`);
      }
      // A release that cannot say whether it is a pre-release must not pass as stable.
      if (typeof release.prerelease !== 'boolean') {
        throw new Error(`A published release of ${repo} has no pre-release flag.`);
      }
      return { tag: release.tag_name as string, at, prerelease: release.prerelease as boolean };
    })
    .sort((a, b) => a.at.localeCompare(b.at));
  const stable = published.filter((r) => !r.prerelease);
  const latest = stable[stable.length - 1];
  return {
    count: published.length,
    latest: latest ? { tag: latest.tag, date: latest.at.slice(0, 10) } : null,
    first: published[0]?.at.slice(0, 10) ?? null,
  };
}

async function getJson(fetchImpl: FetchLike, url: string, token: string): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'krasimirkralev-profile-stats',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  // 204 is how the contributors API answers for an empty repo.
  if (res.status === 204) return [];
  if (!res.ok) {
    throw new Error(`GitHub API request failed: ${res.status} ${res.statusText} (${url})`);
  }
  return res.json();
}

function searchUrl(query: string, page: number, perPage: number): string {
  const params = new URLSearchParams({ q: query, per_page: String(perPage), page: String(page) });
  return `${API}/search/issues?${params}`;
}

/** Every result of a PR search, paged, as the repo each one belongs to. */
async function searchRepos(fetchImpl: FetchLike, token: string, query: string): Promise<string[]> {
  const repos: string[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { total, repos: onPage } = parseSearchPage(
      await getJson(fetchImpl, searchUrl(query, page, PER_PAGE), token),
      query,
    );
    if (total > SEARCH_CAP) {
      throw new Error(
        `"${query}" has ${total} results; the search API lists at most 1,000, so the repos cannot all be counted.`,
      );
    }
    repos.push(...onPage);
    if (repos.length >= total || onPage.length === 0) {
      if (repos.length !== total) {
        throw new Error(
          `"${query}" reported ${total} results but listed ${repos.length}; the results changed while paging.`,
        );
      }
      return repos;
    }
  }
  throw new Error(`"${query}" did not finish within ${MAX_PAGES} pages.`);
}

async function searchCount(fetchImpl: FetchLike, token: string, query: string): Promise<number> {
  return parseSearchPage(await getJson(fetchImpl, searchUrl(query, 1, 1), token), query).total;
}

/** Every item of a paged REST list, such as /repos/{repo}/contributors. */
async function listAll(fetchImpl: FetchLike, token: string, path: string, what: string): Promise<unknown[]> {
  const all: unknown[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await getJson(fetchImpl, `${API}${path}?per_page=${PER_PAGE}&page=${page}`, token);
    if (!Array.isArray(list)) throw new Error(`The ${what} response is not a list.`);
    all.push(...list);
    if (list.length < PER_PAGE) return all;
  }
  throw new Error(`The ${what} did not finish within ${MAX_PAGES} pages.`);
}

/** Count everything the stats card shows, live. Throws rather than guess. */
export async function fetchStats(
  config: StatsConfig,
  token: string,
  options: FetchStatsOptions = {},
): Promise<Stats> {
  const fetchImpl = options.fetch ?? ((url, init) => fetch(url, init));
  const warn = options.warn ?? ((message: string) => console.warn(message));
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`"${date}" is not a YYYY-MM-DD date.`);
  const year = Number(date.slice(0, 4));
  // The year so far, in UTC: the same boundary for the contributions and the year's PRs.
  const yearStart = `${year}-01-01T00:00:00`;
  const yearEnd = `${date}T23:59:59`;
  // is:public keeps every count to what the Action's public-only token sees, whoever runs it.
  const opened = (scope: string) => `is:pr is:public author:${config.login} ${scope}`;
  const merged = (scope: string) => `is:pr is:merged is:public author:${config.login} ${scope}`;
  const contributors = (repo: string) =>
    listAll(fetchImpl, token, `/repos/${repo}/contributors`, `contributors of ${repo}`);

  const rankIn = async (repo: string): Promise<Rank | null> => {
    const found = contributorRank(await contributors(repo), config.login);
    if (!found) warn(`${config.login} is not among the contributors of ${repo}; its rank is left out.`);
    return found && { repo, ...found };
  };

  // Merged before opened: a PR that merges in between is then in both counts,
  // so opened can never come out below merged unless something is wrong.
  const homeMerged = await searchCount(fetchImpl, token, merged(`repo:${config.home.repo}`));
  const homeOpened = await searchCount(fetchImpl, token, opened(`repo:${config.home.repo}`));
  const orgRepos = await searchRepos(fetchImpl, token, merged(`org:${config.org.name}`));
  const orgOpened = await searchCount(fetchImpl, token, opened(`org:${config.org.name}`));
  const homeRank = await rankIn(config.home.repo);
  const ranks: Rank[] = [];
  for (const repo of config.rankRepos) {
    const rank = await rankIn(repo);
    if (rank) ranks.push(rank);
  }

  // A token that cannot see search results gets a 200 with nothing in it, not
  // an error. The contributors API is a second, independent witness.
  const refuseZero = (count: number, where: string, seen: boolean) => {
    if (count === 0 && seen) {
      throw new Error(
        `The search API found 0 merged PRs by ${config.login} in ${where}, but the contributors API lists them there; refusing to publish a wrong zero.`,
      );
    }
  };
  refuseZero(homeMerged, config.home.repo, homeRank !== null);
  refuseZero(
    orgRepos.length,
    `org:${config.org.name}`,
    ranks.some((r) => r.repo.startsWith(`${config.org.name}/`)),
  );
  const refuseFewerOpened = (openedCount: number, mergedCount: number, where: string) => {
    if (openedCount < mergedCount) {
      throw new Error(
        `The search API found ${openedCount} PRs opened by ${config.login} in ${where} ` +
          `but ${mergedCount} merged; refusing to publish counts that disagree.`,
      );
    }
  };
  refuseFewerOpened(homeOpened, homeMerged, config.home.repo);
  refuseFewerOpened(orgOpened, orgRepos.length, `org:${config.org.name}`);

  const collection = parseYear(
    await graphql(
      YEAR_QUERY,
      { login: config.login, from: `${yearStart}Z`, to: `${yearEnd}Z` },
      token,
      fetchImpl,
    ),
    year,
  );
  // One search, so PRs opened against forks count too; contributions leave those out.
  const yearPullRequests = await searchCount(
    fetchImpl,
    token,
    `is:pr is:public author:${config.login} created:${yearStart}+00:00..${yearEnd}+00:00`,
  );
  const thisYear: YearStats = {
    year: collection.year,
    contributions: collection.contributions,
    pullRequests: yearPullRequests,
    repositories: collection.repositories,
  };
  const releases = summarizeReleases(
    await listAll(fetchImpl, token, `/repos/${config.home.repo}/releases`, `releases of ${config.home.repo}`),
    config.home.repo,
  );

  return {
    prompt: config.prompt,
    date,
    thisYear,
    home: {
      label: config.home.label,
      repo: config.home.repo,
      opened: homeOpened,
      merged: homeMerged,
      rank: homeRank,
      releases,
    },
    org: {
      label: config.org.label,
      name: config.org.name,
      opened: orgOpened,
      merged: orgRepos.length,
      repos: new Set(orgRepos).size,
    },
    ranks,
  };
}
