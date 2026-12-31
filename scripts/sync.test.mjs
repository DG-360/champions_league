/* Offline tests for fetch-results.mjs with made-up feeds: node scripts/sync.test.mjs */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { fileURLToPath } from "node:url";
const here = fileURLToPath(new URL(".", import.meta.url)), now = Math.floor(Date.now() / 1000), H = 3600;

if (process.env.SYNC_CASE){                       // child: replace the network, then run the real script
  const c = JSON.parse(process.env.SYNC_CASE), send = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  globalThis.fetch = async (url, o = {}) => {
    url = String(url);
    if (url.includes("token.test")) return send({ access_token: "t" });
    if (url.includes("/standings")) return send({}, 403);
    if (url.includes("football-data")) return send({ matches: c.fd });
    if (url.includes("uefa.com")) return c.uefa ? send(c.uefa) : send({}, 503);
    if (o.method === "PATCH"){ console.log("PATCH " + o.body); return send({}); }
    if (o.method) throw new Error("unexpected write " + url);
    return send(c.db[url.match(/cl2627\/(\w+)\.json/)[1]] ?? null);
  };
  await import("./fetch-results.mjs");
} else {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  const pairs = JSON.parse(readFileSync(here + "league-pairings.json")).map(x => x.split("|"));
  const teams = [...new Set(pairs.map(p => p[1]))], team = n => n === "Barcelona" ? { id: 81, name: n, tla: "FCB" } : { id: 1000 + teams.indexOf(n), name: n, tla: "Q" + (10 + teams.indexOf(n)) };
  const code = n => n === "Barcelona" ? "BAR" : team(n).tla;
  const base = () => {
    const c = { fd: [], uefa: [], db: { fixtures: {}, results: {}, preds: {}, teams: {}, kickoffs: null, meta: {} } };
    pairs.forEach(([md, h, a], i) => {
      const k = now + (md < 7 ? -40 * 24 * H : md === "7" ? 24 * H : 8 * 24 * H), id = h === "Barcelona" || a === "Barcelona" ? "ucl_fcb_md" + md : "fd_" + i;
      c.fd.push({ id: i, utcDate: new Date(k * 1000).toISOString(), status: md < 7 ? "FINISHED" : "TIMED", matchday: +md, stage: "LEAGUE_STAGE", homeTeam: team(h), awayTeam: team(a), score: md < 7 ? { fullTime: { home: 1, away: 0 } } : { fullTime: {} } });
      if (md >= 7) c.uefa.push({ homeTeam: { internationalName: h }, awayTeam: { internationalName: a }, kickOffTime: { dateTime: new Date(k * 1000).toISOString() }, status: "UPCOMING" });
      c.db.fixtures[id] = { id, apiId: i, h: code(h), a: code(a), k, mw: +md };
      c.db.preds[id] = { u1: { h: 1, a: 1 } };
      if (md < 7) c.db.results[id] = { h: 1, a: 0, src: "auto" };
    });
    return c;
  };
  const iso = k => new Date(k * 1000).toISOString();
  const X = pairs.findIndex(p => p[0] === "7" && p[1] !== "Barcelona" && p[2] !== "Barcelona"), id = "fd_" + X;
  const ux = c => c.uefa.find(u => u.homeTeam.internationalName === pairs[X][1] && u.awayTeam.internationalName === pairs[X][2]);
  const run = (c, env = {}) => new Promise(done => {
    const p = spawn(process.execPath, [here + "sync.test.mjs"], { env: { ...process.env, SYNC_CASE: "", ...env, FOOTBALL_DATA_TOKEN: "x".repeat(32), FIREBASE_DB_URL: "https://db.test",
      FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: "t", token_uri: "https://token.test", private_key: key }) }, stdio: ["pipe", "pipe", "pipe"] });
    let out = ""; p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
    p.on("close", exit => { const l = out.split("\n").find(x => x.startsWith("PATCH ")); done({ exit, out, w: l ? JSON.parse(l.slice(6)) : null }); });
  });
  const deletes = w => Object.entries(w).filter(([k, v]) => v === null && !k.startsWith("meta/") && !k.startsWith("kickoffs/")).length;
  const k = r => r.w?.[`fixtures/${id}`]?.k, bad = r => r.w?.["meta/fixtureCheck"].problems.length;
  /* Match X has just finished: football-data says 0-1. */
  const over = (c, hours, score) => { const u = ux(c); c.db.fixtures[id].k = now - hours * H; c.fd[X].utcDate = u.kickOffTime.dateTime = iso(now - hours * H);
    c.fd[X].status = "FINISHED"; c.fd[X].score = { fullTime: { home: 0, away: 1 } }; u.status = score ? "FINISHED" : "LIVE"; if (score) u.score = score; };
  const total = (home, away) => ({ regular: { home, away }, total: { home, away } }), res = r => r.w[`results/${id}`];
  const cases = {
    "score confirmed: saved": [c => over(c, 2, total(0, 1)), r => r.exit === 0 && res(r).h === 0 && res(r).a === 1],
    "scores differ: not saved, reported": [c => over(c, 2, total(0, 0)), r => r.exit === 1 && !res(r)],
    "UEFA match still running: wait": [c => over(c, 2, null), r => r.exit === 0 && !res(r)],
    "still unconfirmed after 7 hours: saved, reported": [c => over(c, 7, null), r => r.exit === 1 && res(r)?.a === 1],
    "saved score wrong, both sources agree: corrected": [c => { over(c, 20, total(0, 1)); c.db.results[id] = { h: 0, a: 0, src: "auto" }; }, r => r.exit === 0 && res(r).a === 1],
    "saved score right, other source wrong: kept": [c => { over(c, 20, total(0, 0)); c.db.results[id] = { h: 0, a: 0, src: "auto" }; }, r => r.exit === 0 && !res(r)],
    "manual score differs from UEFA: reported, kept": [c => { over(c, 20, total(0, 1)); c.db.results[id] = { h: 0, a: 0 }; }, r => r.exit === 1 && !res(r)],
    "saved score changed without UEFA: reported, kept": [c => { over(c, 20, null); c.db.results[id] = { h: 0, a: 0, src: "auto" }; }, r => r.exit === 1 && !res(r)],
    "shoot-out counted in the score: accepted": [c => { over(c, 3, { ...total(1, 1), penalty: { home: 3, away: 4 } }); c.fd[X].score.fullTime = { home: 4, away: 5 }; }, r => r.exit === 0 && res(r).a === 5],
    "all in order": [c => c, r => r.exit === 0 && bad(r) === 0 && deletes(r.w) === 0 && r.w[`fixtures/${id}`].checked],
    "both sources move a match": [c => { c.fd[X].utcDate = ux(c).kickOffTime.dateTime = iso(now + 30 * H); }, r => r.exit === 0 && k(r) === now + 30 * H && r.w["meta/fixtureCheck"].changes.length === 1],
    "only UEFA has the new, earlier time": [c => { ux(c).kickOffTime.dateTime = iso(now + 20 * H); }, r => k(r) === now + 20 * H],
    "started early: locked now": [c => { ux(c).status = "LIVE"; }, r => k(r) <= now + 60],
    "started, but admin time is later: cleared": [c => { ux(c).status = "LIVE"; c.db.kickoffs = { [id]: now + 5 * H }; }, r => r.w[`kickoffs/${id}`] === null],
    "late time after kick-off without UEFA: stays locked": [c => { c.db.fixtures[id].k = now - H; c.fd[X].utcDate = iso(now + 5 * H); c.uefa = null; }, r => r.exit === 1 && k(r) === now - H],
    "postponed and UEFA confirms: reopens": [c => { c.db.fixtures[id].k = now - H; c.fd[X].status = "POSTPONED"; c.fd[X].utcDate = ux(c).kickOffTime.dateTime = iso(now + 50 * H); }, r => k(r) === now + 50 * H],
    "home and away swapped: not published, nothing deleted": [c => { const m = c.fd[X]; [m.homeTeam, m.awayTeam] = [m.awayTeam, m.homeTeam]; }, r => r.exit === 1 && !(`fixtures/${id}` in r.w) && deletes(r.w) === 0 && k(r) === undefined && Object.keys(r.w).filter(x => x.startsWith("fixtures/")).length === 143],
    "match missing from feed: predictions kept": [c => { c.fd.splice(X, 1); }, r => r.exit === 1 && deletes(r.w) === 0],
    "UEFA lacks the match: reported": [c => { c.uefa = c.uefa.filter(u => u !== ux(c)); }, r => r.exit === 1 && bad(r) === 1],
    "UEFA down, match within a day: reported": [c => { c.uefa = null; c.fd[X].utcDate = iso(now + 20 * H); }, r => r.exit === 1 && k(r) === now + 20 * H],
    "unconfirmed knockout match: not added": [c => { c.fd.push({ id: 999, utcDate: iso(now + 48 * H), status: "TIMED", stage: "LAST_16", homeTeam: team("Arsenal"), awayTeam: team("Como"), score: {} }); }, r => r.exit === 1 && !("fixtures/fd_999" in r.w)],
    "new result saved, manual result kept": [c => { delete c.db.results.fd_0; const i = c.fd.findIndex((m, n) => n && m.status === "FINISHED" && c.db.results["fd_" + n]); c.db.results["fd_" + i] = { h: 9, a: 9 }; c.manual = "results/fd_" + i; }, (r, c) => (r.w["results/fd_0"] || r.w["results/ucl_fcb_md1"]) && !(c.manual in r.w)]
  };
  let fails = 0;
  const src = readFileSync(here + "fetch-results.mjs", "utf8"), at = src.indexOf("function nextCheck"), next = new Function("HOUR", src.slice(at, src.indexOf("\n}", at) + 2) + ";return nextCheck")(H);
  for (const [label, got, want] of [["20h before", next([20 * H], 0), null], ["9h before", next([9 * H], 0), 8 * H], ["30 min before", next([H / 2], 0), 1.5 * H],
    ["10 min after kick-off", next([-600], 0), H - 600], ["1h after", next([-H], 0), H / 2], ["3h after", next([-3 * H], 0), H / 2], ["7h after", next([-7 * H], 0), null],
    ["early match on, late one coming", next([-0.5 * H, 1.75 * H], 0), 0.5 * H]])
    if (got === want) console.log("ok   next check, " + label); else { fails++; console.log(`FAIL next check, ${label}: ${got} not ${want}`); }
  await Promise.all(Object.entries(cases).map(async ([name, [change, check]]) => {
    const c = base(); change(c);
    const r = await run(c, { SYNC_CASE: JSON.stringify(c) }); let ok = false;
    try { ok = !!check(r, c); } catch {}
    if (!ok) fails++;
    console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : "\n" + r.out.split("\n").filter(l => !l.startsWith("PATCH")).join("\n").slice(0, 700)));
  }));
  console.log(fails ? `${fails} failed` : "all passed"); process.exit(fails ? 1 : 0);
}
