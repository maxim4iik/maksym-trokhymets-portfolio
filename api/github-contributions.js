// Serverless function: returns the real GitHub contribution calendar
// (last 26 calendar weeks) using GraphQL. Runs server-side so the token never
// reaches the client. Includes private contributions because the token
// belongs to the profile owner (viewer).
export default async function handler(req, res) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    res.status(500).json({ error: "GITHUB_TOKEN not configured" });
    return;
  }

  const query = `
    query {
      viewer {
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks { contributionDays { date contributionCount } }
          }
        }
      }
    }`;

  try {
    const gh = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "maksym-trokhymets-portfolio"
      },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(8000)
    });

    if (!gh.ok) {
      res.status(502).json({ error: `GitHub GraphQL ${gh.status}` });
      return;
    }

    const json = await gh.json();
    const cal =
      json?.data?.viewer?.contributionsCollection?.contributionCalendar;
    if (!cal) {
      res.status(502).json({ error: "Unexpected GraphQL response" });
      return;
    }

    const recentWeeks = cal.weeks.slice(-26);
    const recentDays = recentWeeks.flatMap((w) => w.contributionDays).map((d) => ({
      date: d.date,
      count: d.contributionCount,
      level: bucket(d.contributionCount)
    }));

    // Cache at the edge for an hour — the graph only changes a few times a day.
    res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    const yearDays = cal.weeks.flatMap((w) => w.contributionDays);
    res.status(200).json({
      total: cal.totalContributions,
      days: recentDays,
      stats: yearStats(yearDays)
    });
  } catch (err) {
    res.status(502).json({ error: "Fetch failed" });
  }
}

// Highlights of the year the total covers: the longest run of days with at
// least one contribution, the month and weekday with the most of them, the
// number of active days, and the monthly totals for the last 12 months.
function yearStats(days) {
  let longest = null;
  let activeDays = 0;
  let runStart = null;
  let runLength = 0;
  const months = new Map();
  const weekdays = Array(7).fill(0);

  for (const { date, contributionCount: count } of days) {
    if (count > 0) {
      activeDays += 1;
      runLength += 1;
      runStart ??= date;
      if (!longest || runLength > longest.days) {
        longest = { days: runLength, start: runStart, end: date };
      }
    } else {
      runLength = 0;
      runStart = null;
    }
    const month = date.slice(0, 7);
    months.set(month, (months.get(month) || 0) + count);
    weekdays[new Date(`${date}T12:00:00Z`).getUTCDay()] += count;
  }

  const [month, monthCount] = [...months].reduce(
    (best, entry) => (entry[1] > best[1] ? entry : best),
    ["", 0]
  );
  const weekday = weekdays.indexOf(Math.max(...weekdays));

  return {
    activeDays,
    months: [...months].slice(-12).map(([key, total]) => ({ month: key, count: total })),
    longestStreak: longest,
    busiestMonth: monthCount > 0 ? { month, count: monthCount } : null,
    busiestWeekday: weekdays[weekday] > 0 ? { weekday, count: weekdays[weekday] } : null
  };
}

function bucket(count) {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 4) return 2;
  if (count <= 9) return 3;
  return 4;
}
