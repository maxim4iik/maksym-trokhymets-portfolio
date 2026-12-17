import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import handler, { bucket, yearStats } from '../api/github-contributions.js';

function createMockRes() {
  const headers = new Map();
  let statusCode = null;
  let body;

  const res = {
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
      return res;
    },
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      body = payload;
      return res;
    }
  };

  return {
    res,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    header(name) {
      return headers.get(name.toLowerCase());
    }
  };
}

async function withMockEnv({ token, fetchImpl }, fn) {
  const hadToken = Object.prototype.hasOwnProperty.call(process.env, 'GITHUB_TOKEN');
  const originalToken = process.env.GITHUB_TOKEN;
  const originalFetch = globalThis.fetch;

  if (token === undefined) {
    delete process.env.GITHUB_TOKEN;
  } else {
    process.env.GITHUB_TOKEN = token;
  }

  if (fetchImpl !== undefined) {
    globalThis.fetch = fetchImpl;
  }

  try {
    return await fn();
  } finally {
    if (hadToken) {
      process.env.GITHUB_TOKEN = originalToken;
    } else {
      delete process.env.GITHUB_TOKEN;
    }
    globalThis.fetch = originalFetch;
  }
}

function makeMonthDays(monthCounts) {
  return monthCounts.map(([month, count]) => ({
    date: `${month}-15`,
    contributionCount: count
  }));
}

function buildFiftyThreeWeeks({ startDate = '2025-12-14', countForDay }) {
  const start = new Date(`${startDate}T12:00:00Z`);
  const weeks = [];
  let totalContributions = 0;

  for (let w = 0; w < 53; w += 1) {
    const contributionDays = [];
    for (let d = 0; d < 7; d += 1) {
      const current = new Date(start.getTime() + (w * 7 + d) * 86_400_000);
      const date = current.toISOString().slice(0, 10);
      const contributionCount = countForDay(date, w, d);
      totalContributions += contributionCount;
      contributionDays.push({ date, contributionCount });
    }
    weeks.push({ contributionDays });
  }

  return { totalContributions, weeks };
}

describe('bucket', () => {
  it('maps contribution counts across all threshold boundaries', () => {
    const cases = [
      [-5, 0],
      [-1, 0],
      [0, 0],
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 2],
      [5, 3],
      [9, 3],
      [10, 4],
      [42, 4]
    ];

    for (const [input, expected] of cases) {
      assert.equal(bucket(input), expected, `bucket(${input}) should be ${expected}`);
    }
  });
});

describe('yearStats', () => {
  it('computes busiestMonth over only the returned 12-month slice when the dropped 13th month is higher', () => {
    const days = makeMonthDays([
      ['2025-01', 120],
      ['2025-02', 5],
      ['2025-03', 10],
      ['2025-04', 15],
      ['2025-05', 42],
      ['2025-06', 8],
      ['2025-07', 12],
      ['2025-08', 20],
      ['2025-09', 30],
      ['2025-10', 18],
      ['2025-11', 25],
      ['2025-12', 14],
      ['2026-01', 9]
    ]);

    const stats = yearStats(days);

    assert.equal(stats.months.length, 12);
    assert.equal(stats.months[0].month, '2025-02');
    assert.equal(stats.months.at(-1).month, '2026-01');
    assert.deepEqual(stats.busiestMonth, { month: '2025-05', count: 42 });
    assert.equal(stats.activeDays, 13);
    // 2025-01-15 is a Wednesday (UTC day 3) and contributes 120 to full-year weekday totals.
    assert.equal(stats.busiestWeekday.weekday, 3);
    assert.ok(stats.busiestWeekday.count >= 120);
  });

  it('ignores a dropped 13th month that ties a month in the 12-month slice', () => {
    const days = makeMonthDays([
      ['2025-01', 35],
      ['2025-02', 1],
      ['2025-03', 2],
      ['2025-04', 3],
      ['2025-05', 4],
      ['2025-06', 35],
      ['2025-07', 5],
      ['2025-08', 6],
      ['2025-09', 7],
      ['2025-10', 8],
      ['2025-11', 9],
      ['2025-12', 10],
      ['2026-01', 11]
    ]);

    const stats = yearStats(days);

    assert.deepEqual(stats.busiestMonth, { month: '2025-06', count: 35 });
  });

  it('returns busiestMonth: null when only the dropped 13th month has activity', () => {
    const days = makeMonthDays([
      ['2025-01', 15],
      ['2025-02', 0],
      ['2025-03', 0],
      ['2025-04', 0],
      ['2025-05', 0],
      ['2025-06', 0],
      ['2025-07', 0],
      ['2025-08', 0],
      ['2025-09', 0],
      ['2025-10', 0],
      ['2025-11', 0],
      ['2025-12', 0],
      ['2026-01', 0]
    ]);

    const stats = yearStats(days);

    assert.equal(stats.months.length, 12);
    assert.equal(stats.busiestMonth, null);
    assert.equal(stats.activeDays, 1);
    assert.deepEqual(stats.longestStreak, {
      days: 1,
      start: '2025-01-15',
      end: '2025-01-15'
    });
    assert.deepEqual(stats.busiestWeekday, { weekday: 3, count: 15 });
  });

  it('breaks ties within the 12-month slice in favor of the earliest month', () => {
    const days = makeMonthDays([
      ['2025-02', 4],
      ['2025-03', 20],
      ['2025-04', 10],
      ['2025-05', 20],
      ['2025-06', 20]
    ]);

    const stats = yearStats(days);

    assert.equal(stats.months.length, 5);
    assert.deepEqual(stats.busiestMonth, { month: '2025-03', count: 20 });
  });

  it('returns a fresh object for busiestMonth without aliasing stats.months', () => {
    const days = makeMonthDays([
      ['2025-10', 7],
      ['2025-11', 19],
      ['2025-12', 4]
    ]);

    const stats = yearStats(days);
    const matchingMonth = stats.months.find((entry) => entry.month === '2025-11');

    assert.deepEqual(stats.busiestMonth, matchingMonth);
    assert.notEqual(stats.busiestMonth, matchingMonth);

    stats.busiestMonth.count = 999;
    assert.equal(matchingMonth.count, 19);
  });

  it('handles empty input', () => {
    assert.deepEqual(yearStats([]), {
      activeDays: 0,
      months: [],
      longestStreak: null,
      busiestMonth: null,
      busiestWeekday: null
    });
  });

  it('tracks longestStreak, activeDays, and busiestWeekday accurately', () => {
    const days = [
      { date: '2026-03-02', contributionCount: 2 }, // Mon (1)
      { date: '2026-03-03', contributionCount: 3 }, // Tue (2)
      { date: '2026-03-04', contributionCount: 0 }, // Wed (3)
      { date: '2026-03-05', contributionCount: 1 }, // Thu (4)
      { date: '2026-03-06', contributionCount: 4 }, // Fri (5)
      { date: '2026-03-07', contributionCount: 5 }, // Sat (6)
      { date: '2026-03-08', contributionCount: 0 }, // Sun (0)
      { date: '2026-03-09', contributionCount: 1 }, // Mon (1)
      { date: '2026-03-10', contributionCount: 1 }, // Tue (2)
      { date: '2026-03-11', contributionCount: 6 }  // Wed (3)
    ];

    const stats = yearStats(days);

    assert.equal(stats.activeDays, 8);
    // Two streaks of length 3; strict > keeps the earlier streak.
    assert.deepEqual(stats.longestStreak, {
      days: 3,
      start: '2026-03-05',
      end: '2026-03-07'
    });
    assert.deepEqual(stats.busiestWeekday, { weekday: 3, count: 6 });
    assert.deepEqual(stats.busiestMonth, { month: '2026-03', count: 23 });
  });
});

describe('handler HTTP method guard', () => {
  it('rejects disallowed methods and missing method with 405 before checking token or calling fetch', async () => {
    const requests = [
      { method: 'POST' },
      { method: 'PUT' },
      { method: 'DELETE' },
      { method: 'PATCH' },
      { method: 'OPTIONS' },
      { method: 'get' },
      {},
      undefined
    ];

    let fetchCalls = 0;
    await withMockEnv(
      {
        token: undefined,
        fetchImpl: async () => {
          fetchCalls += 1;
          throw new Error('fetch should not be called');
        }
      },
      async () => {
        for (const req of requests) {
          const mock = createMockRes();
          await handler(req, mock.res);

          assert.equal(mock.statusCode, 405);
          assert.equal(mock.header('allow'), 'GET, HEAD');
          assert.equal(mock.header('cache-control'), undefined);
          assert.deepEqual(mock.body, { error: 'Method not allowed' });
        }
      }
    );

    assert.equal(fetchCalls, 0);
  });

  it('accepts GET and HEAD requests and returns 200 with Cache-Control', async () => {
    const calendar = {
      totalContributions: 3,
      weeks: [
        {
          contributionDays: [
            { date: '2026-04-01', contributionCount: 3 }
          ]
        }
      ]
    };

    for (const method of ['GET', 'HEAD']) {
      let fetchCalls = 0;
      await withMockEnv(
        {
          token: 'test-token',
          fetchImpl: async (url, init) => {
            fetchCalls += 1;
            assert.equal(url, 'https://api.github.com/graphql');
            assert.equal(init.method, 'POST');
            assert.equal(init.headers.Authorization, 'bearer test-token');
            return {
              ok: true,
              status: 200,
              json: async () => ({
                data: {
                  viewer: {
                    contributionsCollection: {
                      contributionCalendar: calendar
                    }
                  }
                }
              })
            };
          }
        },
        async () => {
          const mock = createMockRes();
          await handler({ method }, mock.res);

          assert.equal(fetchCalls, 1);
          assert.equal(mock.statusCode, 200);
          assert.equal(
            mock.header('cache-control'),
            'public, s-maxage=3600, stale-while-revalidate=86400'
          );
          assert.equal(mock.body.total, 3);
          assert.deepEqual(mock.body.days, [
            { date: '2026-04-01', count: 3, level: 2 }
          ]);
          assert.deepEqual(mock.body.stats.busiestMonth, {
            month: '2026-04',
            count: 3
          });
        }
      );
    }
  });
});

describe('handler error and payload validation', () => {
  it('returns 500 when GITHUB_TOKEN is missing on GET', async () => {
    let fetchCalls = 0;
    await withMockEnv(
      {
        token: undefined,
        fetchImpl: async () => {
          fetchCalls += 1;
          throw new Error('fetch should not be called');
        }
      },
      async () => {
        const mock = createMockRes();
        await handler({ method: 'GET' }, mock.res);

        assert.equal(mock.statusCode, 500);
        assert.equal(mock.header('cache-control'), undefined);
        assert.deepEqual(mock.body, { error: 'GITHUB_TOKEN not configured' });
      }
    );

    assert.equal(fetchCalls, 0);
  });

  it('returns 502 with upstream status when GitHub GraphQL returns non-OK HTTP', async () => {
    await withMockEnv(
      {
        token: 'test-token',
        fetchImpl: async () => ({ ok: false, status: 503 })
      },
      async () => {
        const mock = createMockRes();
        await handler({ method: 'GET' }, mock.res);

        assert.equal(mock.statusCode, 502);
        assert.equal(mock.header('cache-control'), undefined);
        assert.deepEqual(mock.body, { error: 'GitHub GraphQL 503' });
      }
    );
  });

  it('returns 502 Fetch failed when fetch rejects', async () => {
    await withMockEnv(
      {
        token: 'test-token',
        fetchImpl: async () => {
          throw new Error('network error');
        }
      },
      async () => {
        const mock = createMockRes();
        await handler({ method: 'GET' }, mock.res);

        assert.equal(mock.statusCode, 502);
        assert.equal(mock.header('cache-control'), undefined);
        assert.deepEqual(mock.body, { error: 'Fetch failed' });
      }
    );
  });

  it('returns 502 Unexpected GraphQL response for malformed calendar payloads', async () => {
    const wrapCalendar = (contributionCalendar) => ({
      data: {
        viewer: {
          contributionsCollection: {
            contributionCalendar
          }
        }
      }
    });

    const malformedPayloads = [
      ['null JSON root', null],
      ['missing contributionCalendar', { data: {} }],
      ['GraphQL errors payload', { data: null, errors: [{ message: 'Bad credentials' }] }],
      ['non-object calendar', wrapCalendar('invalid')],
      ['cal.weeks is null', wrapCalendar({ totalContributions: 0, weeks: null })],
      ['cal.weeks is undefined', wrapCalendar({ totalContributions: 0 })],
      ['cal.weeks is object', wrapCalendar({ totalContributions: 0, weeks: {} })],
      ['cal.weeks is string', wrapCalendar({ totalContributions: 0, weeks: '[]' })],
      ['cal.weeks is number', wrapCalendar({ totalContributions: 0, weeks: 12 })],
      ['week entry is null', wrapCalendar({ totalContributions: 0, weeks: [null] })],
      ['week missing contributionDays', wrapCalendar({ totalContributions: 0, weeks: [{}] })],
      [
        'week contributionDays non-array',
        wrapCalendar({ totalContributions: 0, weeks: [{ contributionDays: 'bad' }] })
      ],
      [
        'day entry is null',
        wrapCalendar({ totalContributions: 0, weeks: [{ contributionDays: [null] }] })
      ],
      [
        'day date is not string',
        wrapCalendar({
          totalContributions: 1,
          weeks: [{ contributionDays: [{ date: 20260101, contributionCount: 1 }] }]
        })
      ],
      [
        'day contributionCount is string',
        wrapCalendar({
          totalContributions: 1,
          weeks: [{ contributionDays: [{ date: '2026-01-01', contributionCount: '1' }] }]
        })
      ],
      [
        'day contributionCount is NaN',
        wrapCalendar({
          totalContributions: 1,
          weeks: [{ contributionDays: [{ date: '2026-01-01', contributionCount: Number.NaN }] }]
        })
      ],
      [
        'day contributionCount is Infinity',
        wrapCalendar({
          totalContributions: 1,
          weeks: [
            {
              contributionDays: [
                { date: '2026-01-01', contributionCount: Number.POSITIVE_INFINITY }
              ]
            }
          ]
        })
      ]
    ];

    for (const [label, payload] of malformedPayloads) {
      await withMockEnv(
        {
          token: 'test-token',
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => payload
          })
        },
        async () => {
          const mock = createMockRes();
          await handler({ method: 'GET' }, mock.res);

          assert.equal(mock.statusCode, 502, `${label}: expected 502`);
          assert.equal(
            mock.header('cache-control'),
            undefined,
            `${label}: should not set Cache-Control`
          );
          assert.deepEqual(
            mock.body,
            { error: 'Unexpected GraphQL response' },
            `${label}: expected Unexpected GraphQL response`
          );
        }
      );
    }
  });

  it('supports valid empty cal.weeks array', async () => {
    await withMockEnv(
      {
        token: 'test-token',
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              viewer: {
                contributionsCollection: {
                  contributionCalendar: {
                    totalContributions: 0,
                    weeks: []
                  }
                }
              }
            }
          })
        })
      },
      async () => {
        const mock = createMockRes();
        await handler({ method: 'GET' }, mock.res);

        assert.equal(mock.statusCode, 200);
        assert.equal(
          mock.header('cache-control'),
          'public, s-maxage=3600, stale-while-revalidate=86400'
        );
        assert.deepEqual(mock.body, {
          total: 0,
          days: [],
          stats: {
            activeDays: 0,
            months: [],
            longestStreak: null,
            busiestMonth: null,
            busiestWeekday: null
          }
        });
      }
    );
  });

  it('slices 53-week (13-month) calendars to 26 recent weeks and computes busiestMonth over the 12-month slice', async () => {
    // 2025-12-14 + 53*7 - 1 days = 2026-12-19, spanning 13 distinct YYYY-MM months (2025-12 .. 2026-12).
    const calendar = buildFiftyThreeWeeks({
      startDate: '2025-12-14',
      countForDay(date) {
        if (date.startsWith('2025-12')) return 10; // dropped 13th month: 18 days * 10 = 180
        if (date === '2026-08-15') return 50;      // busiest month inside the 12-month slice
        if (date === '2026-12-19') return 5;       // inside last 26 weeks
        return 0;
      }
    });

    await withMockEnv(
      {
        token: 'test-token',
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              viewer: {
                contributionsCollection: {
                  contributionCalendar: calendar
                }
              }
            }
          })
        })
      },
      async () => {
        const mock = createMockRes();
        await handler({ method: 'GET' }, mock.res);

        assert.equal(mock.statusCode, 200);
        assert.equal(
          mock.header('cache-control'),
          'public, s-maxage=3600, stale-while-revalidate=86400'
        );
        assert.equal(mock.body.total, calendar.totalContributions);
        assert.equal(mock.body.days.length, 26 * 7);
        assert.deepEqual(mock.body.days.at(-1), {
          date: '2026-12-19',
          count: 5,
          level: 3
        });

        assert.equal(mock.body.stats.months.length, 12);
        assert.equal(mock.body.stats.months[0].month, '2026-01');
        assert.equal(mock.body.stats.months.at(-1).month, '2026-12');
        assert.deepEqual(mock.body.stats.busiestMonth, {
          month: '2026-08',
          count: 50
        });
        assert.equal(mock.body.stats.activeDays, 20);
        assert.deepEqual(mock.body.stats.longestStreak, {
          days: 18,
          start: '2025-12-14',
          end: '2025-12-31'
        });
      }
    );
  });
});
