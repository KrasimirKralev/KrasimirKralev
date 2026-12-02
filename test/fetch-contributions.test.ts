import { describe, it, expect } from 'vitest';
import { graphql, parseContributions, type FetchLike } from '../src/fetch-contributions';

const RESPONSE = {
  data: {
    user: {
      contributionsCollection: {
        contributionCalendar: {
          weeks: [
            {
              contributionDays: [
                { date: '2026-06-01', contributionCount: 0, contributionLevel: 'NONE' },
                { date: '2026-06-02', contributionCount: 5, contributionLevel: 'SECOND_QUARTILE' },
              ],
            },
            {
              contributionDays: [
                { date: '2026-06-08', contributionCount: 12, contributionLevel: 'FOURTH_QUARTILE' },
              ],
            },
          ],
        },
      },
    },
  },
};

describe('parseContributions', () => {
  it('maps weeks and days into a ContributionGrid with numeric levels', () => {
    const grid = parseContributions(RESPONSE);

    expect(grid.weeks).toHaveLength(2);
    expect(grid.weeks[0]).toEqual([
      { date: '2026-06-01', count: 0, level: 0 },
      { date: '2026-06-02', count: 5, level: 2 },
    ]);
    expect(grid.weeks[1]![0]).toEqual({ date: '2026-06-08', count: 12, level: 4 });
  });

  it('throws a clear error when the user is missing (bad login/token)', () => {
    expect(() => parseContributions({ data: { user: null } })).toThrow(/contribution/i);
  });
});

describe('graphql', () => {
  const TOKEN = 'test-token-value';
  const answering = (response: Response) => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      seen.push({ url, init });
      return response;
    };
    return { fetchImpl, seen };
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('posts the query and its variables with the token as a bearer header, and returns the answer', async () => {
    const { fetchImpl, seen } = answering(json({ data: { ok: true } }));
    const answer = await graphql('query { ok }', { login: 'octo' }, TOKEN, fetchImpl);

    expect(answer).toEqual({ data: { ok: true } });
    expect(seen[0]!.url).toBe('https://api.github.com/graphql');
    expect(seen[0]!.init?.method).toBe('POST');
    expect(new Headers(seen[0]!.init?.headers).get('authorization')).toBe(`bearer ${TOKEN}`);
    expect(JSON.parse(String(seen[0]!.init?.body))).toEqual({ query: 'query { ok }', variables: { login: 'octo' } });
  });

  it('fails on an HTTP error, naming the status and never the token', async () => {
    const { fetchImpl } = answering(json({ message: 'Bad credentials' }, 401));
    const error = await graphql('query { ok }', {}, TOKEN, fetchImpl).then(
      () => new Error('no error'),
      (e: Error) => e,
    );
    expect(error.message).toMatch(/401/);
    expect(error.message).not.toContain(TOKEN);
  });

  it('fails on GraphQL errors, which arrive with a 200', async () => {
    const { fetchImpl } = answering(json({ errors: [{ message: 'Field does not exist' }] }));
    await expect(graphql('query { nope }', {}, TOKEN, fetchImpl)).rejects.toThrow(/Field does not exist/);
  });
});
