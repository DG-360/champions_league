/* UEFA Champions League fixture + result synchronizer for GitHub Actions.
   football-data.org supplies fixtures and results. Before publishing:
   - who plays whom in the league phase must match league-pairings.json
   - matches in the next two weeks are checked against UEFA's own match feed,
     and UEFA's kick-off time wins if the two differ
   - a match that has started can never be reopened by a bad time
   - a new score is saved only when UEFA shows the same final score, and scores
     from the last week are compared with UEFA's again on every run
   With LOOP=1 a run that starts within 10 hours of a match stays alive, because
   GitHub often delays scheduled runs by hours. It sleeps until nextCheck(). */

import { readFileSync, appendFileSync } from "node:fs";
import { firebaseAuthHeader } from "./firebase-token.mjs";
import { updateOdds } from "./fetch-odds.mjs";

const ROOT = "cl2627";
const COMPETITION = "CL";
const PAIRINGS = new Set(JSON.parse(readFileSync(new URL("./league-pairings.json", import.meta.url), "utf8")));
const HOUR = 3600, DAY = 24 * HOUR;
const STARTED = new Set(["IN_PLAY","PAUSED","EXTRA_TIME","PENALTY_SHOOTOUT","SUSPENDED","FINISHED","AWARDED","LIVE"]);

const INCLUDE_STAGES = new Set([
  "LEAGUE_STAGE", "LEAGUE_PHASE", "REGULAR_SEASON", "GROUP_STAGE",
  "PLAYOFFS", "LAST_16", "ROUND_OF_16", "QUARTER_FINALS",
  "SEMI_FINALS", "FINAL"
]);

const STAGE_ORDER = {
  PLAYOFFS: 9,
  LAST_16: 10,
  ROUND_OF_16: 10,
  QUARTER_FINALS: 11,
  SEMI_FINALS: 12,
  FINAL: 13
};

const BARCELONA = {
  id:81,
  name:"FC Barcelona",
  shortName:"Barcelona",
  tla:"FCB",
  crest:"https://crests.football-data.org/81.svg"
};

/* UEFA-confirmed Barcelona slots. These are only used to repair a genuinely
   incomplete provider feed; if the provider already has Barcelona's eight
   league-phase matches, no repair is attempted. */
const BARCA_FALLBACK = [
  {md:1, home:true,  opponent:["feyenoord"],                       utc:"2026-09-09T16:45:00Z"},
  {md:2, home:false, opponent:["galatasaray"],                     utc:"2026-10-13T19:00:00Z"},
  {md:3, home:false, opponent:["paris saint germain","paris"],    utc:"2026-10-20T19:00:00Z"},
  {md:4, home:true,  opponent:["aston villa"],                     utc:"2026-11-03T20:00:00Z"},
  {md:5, home:false, opponent:["sabah"],                           utc:"2026-11-25T17:45:00Z"},
  {md:6, home:true,  opponent:["manchester city","man city"],    utc:"2026-12-08T20:00:00Z"},
  {md:7, home:false, opponent:["sporting cp","sporting"],        utc:"2027-01-20T20:00:00Z"},
  {md:8, home:true,  opponent:["como"],                            utc:"2027-01-27T20:00:00Z"}
];

const UEFA_TEAM_ALIASES = {
  "AEK Athens":["aek athens","pae aek","aek"],
  "LASK":["lask","lask linz"],
  "Club Brugge":["club brugge","club brugge kv"],
  "Aston Villa":["aston villa","aston villa fc"],
  "Borussia Dortmund":["borussia dortmund","b dortmund","bvb"],
  "Villarreal":["villarreal","villarreal cf"],
  "Porto":["porto","fc porto"],
  "Manchester City":["manchester city","manchester city fc","man city","mci"],
  "Lille":["lille","lille osc"],
  "Real Betis":["real betis","real betis seville"],
  "Real Madrid":["real madrid","real madrid cf"],
  "Inter":["inter","inter milano","fc internazionale milano","internazionale","int"],
  "Barcelona":["barcelona","fc barcelona","bar"],
  "Feyenoord":["feyenoord","feyenoord rotterdam"],
  "Stuttgart":["stuttgart","vfb stuttgart"],
  "Viking":["viking","viking fk"],
  "Liverpool":["liverpool","liverpool fc"],
  "Atlético de Madrid":["atletico de madrid","atletico madrid","club atletico de madrid","atm"],
  "Paris Saint-Germain":["paris saint germain","paris sg","paris","psg"],
  "Slovan Bratislava":["slovan bratislava","sk slovan bratislava","s bratislava","slo"],
  "Sporting CP":["sporting cp","sporting lisbon","sporting clube de portugal","spo"],
  "Galatasaray":["galatasaray","galatasaray istanbul","gal"],
  "Napoli":["napoli","ssc napoli","nap"],
  "Arsenal":["arsenal","arsenal fc","ars"],
  "Fenerbahçe":["fenerbahce","fenerbahce istanbul","fen"],
  "Roma":["roma","as roma","rom"],
  "PSV Eindhoven":["psv eindhoven","psv"],
  "Shakhtar Donetsk":["shakhtar donetsk","fc shakhtar donetsk","shakhtar","sha"],
  "Como":["como","como 1907","com"],
  "Leipzig":["leipzig","rb leipzig","rbl"],
  "Bayern München":["bayern munchen","bayern munich","fc bayern munchen","bmu"],
  "Bodø/Glimt":["bodo glimt","bodoe glimt","fk bodo glimt","bog"],
  "Manchester United":["manchester united","manchester united fc","man utd","mun"],
  "Sabah":["sabah","sabah masazir","sabah fk","sbh"],
  "Slavia Praha":["slavia praha","slavia prague","sk slavia praha","sla"],
  "Lens":["lens","rc lens","racing club de lens","rcl"]
};

const DISPLAY_NAME = {
  "AEK Athens":"AEK Athens",
  "LASK":"LASK",
  "Club Brugge":"Club Brugge",
  "Aston Villa":"Aston Villa",
  "Borussia Dortmund":"Dortmund",
  "Villarreal":"Villarreal",
  "Porto":"Porto",
  "Manchester City":"Man City",
  "Lille":"Lille",
  "Real Betis":"Real Betis",
  "Real Madrid":"Real Madrid",
  "Inter":"Inter",
  "Barcelona":"Barcelona",
  "Feyenoord":"Feyenoord",
  "Stuttgart":"Stuttgart",
  "Viking":"Viking",
  "Liverpool":"Liverpool",
  "Atlético de Madrid":"Atleti",
  "Paris Saint-Germain":"Paris",
  "Slovan Bratislava":"Slovan",
  "Sporting CP":"Sporting CP",
  "Galatasaray":"Galatasaray",
  "Napoli":"Napoli",
  "Arsenal":"Arsenal",
  "Fenerbahçe":"Fenerbahçe",
  "Roma":"Roma",
  "PSV Eindhoven":"PSV",
  "Shakhtar Donetsk":"Shakhtar",
  "Como":"Como",
  "Leipzig":"Leipzig",
  "Bayern München":"Bayern München",
  "Bodø/Glimt":"Bodø/Glimt",
  "Manchester United":"Man Utd",
  "Sabah":"Sabah",
  "Slavia Praha":"Slavia Praha",
  "Lens":"Lens"
};

function say(...args){ console.log("[ucl-sync]", ...args); }

function norm(s){
  return String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
}
const ALIAS_LOOKUP = (() => {
  const m = new Map();
  for (const [canonical, aliases] of Object.entries(UEFA_TEAM_ALIASES))
    for (const a of [canonical,...aliases]) m.set(norm(a),canonical);
  return m;
})();

function canonicalName(team){
  if (!team) return "";
  if (Number(team.id) === 81) return "Barcelona";
  const values = [team.name,team.shortName,team.tla].map(norm).filter(Boolean);
  for (const v of values){
    if (ALIAS_LOOKUP.has(v)) return ALIAS_LOOKUP.get(v);
  }
  for (const [alias,canonical] of ALIAS_LOOKUP){
    if (alias.length >= 5 && values.some(v => v.includes(alias) || alias.includes(v))) return canonical;
  }
  return team.name || team.shortName || team.tla || "";
}

function isBarcelonaIdentity(team){ return canonicalName(team) === "Barcelona"; }

function cleanCode(team){
  if (isBarcelonaIdentity(team)) return "BAR";
  const tla = String(team?.tla || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (tla.length >= 2 && tla.length <= 5) return tla;
  if (team?.id != null) return "T" + String(team.id).replace(/[^0-9A-Za-z]/g, "");
  const seed = String(team?.name || team?.shortName || "TEAM").toUpperCase();
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return "T" + h.toString(36).toUpperCase();
}

function assignedTeam(team){ return !!(team && team.id != null && (team.name || team.shortName)); }

function hashColor(seed, shift=0){
  let h = 0;
  for (const ch of String(seed || "team")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = (h + shift) % 360, s = 58, l = shift ? 72 : 46;
  const a = s * Math.min(l,100-l) / 100;
  const f = n => {
    const k = (n + hue/30) % 12;
    const c = l - a * Math.max(-1, Math.min(k-3, 9-k, 1));
    return Math.round(255*c/100).toString(16).padStart(2,"0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function teamPayload(team){
  const code = cleanCode(team);
  const canonical = canonicalName(team);
  const label = DISPLAY_NAME[canonical] || team?.shortName || team?.name || code;
  const base = hashColor(team?.id || canonical || label, 0);
  const accent = hashColor(team?.id || canonical || label, 67);
  return [label,label,base,base,accent,"solid",0,team?.crest || null];
}

function normalizedStage(match){ return String(match?.stage || "").toUpperCase(); }
function included(match){
  const st = normalizedStage(match);
  return INCLUDE_STAGES.has(st) && assignedTeam(match?.homeTeam) && assignedTeam(match?.awayTeam);
}
function isLeagueStage(match){
  const st = normalizedStage(match), md = Number(match?.matchday);
  return md >= 1 && md <= 8 && ["LEAGUE_STAGE","LEAGUE_PHASE","REGULAR_SEASON","GROUP_STAGE"].includes(st);
}

function roundInfo(match){
  const st = normalizedStage(match), md = Number(match?.matchday);
  if (isLeagueStage(match)) return {mw:md,round:`League phase · Matchday ${md}`};
  if (md >= 1 && md <= 8 && !STAGE_ORDER[st]) return {mw:md,round:`League phase · Matchday ${md}`};
  const mw = STAGE_ORDER[st] || (8 + Math.max(1, md || 1));
  const label = ({PLAYOFFS:"Knockout phase play-offs",LAST_16:"Round of 16",ROUND_OF_16:"Round of 16",QUARTER_FINALS:"Quarter-finals",SEMI_FINALS:"Semi-finals",FINAL:"Final"})[st]
    || st.replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase());
  return {mw,round:label||`Round ${mw}`};
}

function isBarcelonaTeam(team){ return canonicalName(team) === "Barcelona"; }
function sameTeam(a,b){
  if (!a || !b) return false;
  const ca = canonicalName(a), cb = canonicalName(b);
  if (ca && cb && ca === cb) return true;
  if (a.id != null && b.id != null) return String(a.id) === String(b.id);
  return false;
}

function fixtureId(match){
  const md = Number(match?.matchday);
  if (md >= 1 && md <= 8 && (isBarcelonaTeam(match?.homeTeam) || isBarcelonaTeam(match?.awayTeam))) return `ucl_fcb_md${md}`;
  return `fd_${match.id}`;
}
function fixturePayload(match){
  const {mw,round} = roundInfo(match);
  return {id:fixtureId(match),apiId:match.id,h:cleanCode(match.homeTeam),a:cleanCode(match.awayTeam),k:Math.floor(new Date(match.utcDate).getTime()/1000),mw,round,stage:normalizedStage(match),status:match.status||"SCHEDULED",updated:Date.now()};
}
function resultPayload(match){
  const ft = match?.score?.fullTime;
  if (match.status !== "FINISHED" || !ft || ft.home == null || ft.away == null) return null;
  const out = {h:Number(ft.home),a:Number(ft.away),at:Date.now(),src:"auto",apiId:match.id};
  const winner = match?.score?.winner;
  if (winner === "HOME_TEAM") out.winnerCode = cleanCode(match.homeTeam);
  if (winner === "AWAY_TEAM") out.winnerCode = cleanCode(match.awayTeam);
  if (match?.score?.penalties?.home != null) out.ph = Number(match.score.penalties.home);
  if (match?.score?.penalties?.away != null) out.pa = Number(match.score.penalties.away);
  return out;
}

function providerTeams(matches){
  const seen = new Map();
  for (const m of matches) for (const t of [m.homeTeam,m.awayTeam]) if (assignedTeam(t)) seen.set(String(t.id),t);
  return [...seen.values()];
}
function findProviderTeam(pool,aliases){
  const keys = aliases.map(norm);
  return pool.find(t => {
    const names = [norm(t?.name),norm(t?.shortName),norm(t?.tla)];
    return keys.some(k => names.some(n => n === k || (n&&k&&n.includes(k)) || (n&&k&&k.includes(n))));
  }) || null;
}

function repairBarcelona(matches){
  const sourceBarca = matches.filter(m => isLeagueStage(m) && (isBarcelonaTeam(m.homeTeam) || isBarcelonaTeam(m.awayTeam)));
  if (sourceBarca.length >= 8){
    say(`Barcelona provider feed already complete: ${sourceBarca.length} league-phase fixtures; fallback skipped`);
    return matches;
  }

  const pool = providerTeams(matches);
  let repaired = 0, added = 0;
  for (const spec of BARCA_FALLBACK){
    const opp = findProviderTeam(pool,spec.opponent);
    if (!opp) throw new Error(`Barcelona repair could not resolve opponent for MD${spec.md}: ${spec.opponent.join("/")}`);
    const already = matches.find(m => Number(m.matchday)===spec.md && isLeagueStage(m) && (isBarcelonaTeam(m.homeTeam)||isBarcelonaTeam(m.awayTeam)) && (sameTeam(m.homeTeam,opp)||sameTeam(m.awayTeam,opp)));
    if (already){ already.utcDate = spec.utc; continue; }
    const slot = matches.find(m => Number(m.matchday)===spec.md && isLeagueStage(m) && (spec.home ? sameTeam(m.awayTeam,opp) : sameTeam(m.homeTeam,opp)));
    if (slot){
      if (spec.home) slot.homeTeam = BARCELONA; else slot.awayTeam = BARCELONA;
      slot.utcDate = spec.utc;
      slot.stage = "LEAGUE_STAGE";
      slot._barcaRepaired = true;
      repaired++;
      continue;
    }
    matches.push({id:`fallback_fcb_md${spec.md}`,utcDate:spec.utc,status:"SCHEDULED",matchday:spec.md,stage:"LEAGUE_STAGE",homeTeam:spec.home?BARCELONA:opp,awayTeam:spec.home?opp:BARCELONA,score:{fullTime:{home:null,away:null},winner:null},_fallback:true});
    added++;
  }
  if (repaired || added) say(`Barcelona repair: ${repaired} malformed slots replaced · ${added} missing slots added`);
  return matches;
}

const pairName = m => `${canonicalName(m.homeTeam)} v ${canonicalName(m.awayTeam)}`;
const when = k => new Date(k * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

/* Splits off league matches whose opponents differ from the official draw.
   "complete" is true only when all 144 are present and correct; nothing is ever
   deleted from the database otherwise. */
function checkPairings(matches, problems){
  const seen = new Set();
  const good = matches.filter(m => {
    if (!isLeagueStage(m)) return true;
    const key = `${Number(m.matchday)}|${canonicalName(m.homeTeam)}|${canonicalName(m.awayTeam)}`;
    if (PAIRINGS.has(key) && !seen.has(key)){ seen.add(key); return true; }
    problems.push(`Matchday ${m.matchday}: ${pairName(m)} is not in the official draw, so it was not updated`);
    return false;
  });
  const missing = PAIRINGS.size - seen.size;
  if (missing) problems.push(`${missing} league-phase matches are missing from the fixture feed`);
  return { good, complete: !missing && good.length === matches.length };
}

/* When to look again, given the kick-offs that have no result yet: once an hour
   before kick-off (has the time moved?), then for results from one hour after
   kick-off, every 30 minutes. Null when no match is near. */
function nextCheck(kickoffs, now){
  const near = kickoffs.filter(k => k > now - 6 * HOUR && k < now + 10 * HOUR);
  if (!near.length) return null;
  return Math.min(...near.map(k => k - HOUR > now + 60 ? k - HOUR : k + HOUR > now ? k + HOUR : now + HOUR / 2));
}

async function uefaMatches(now){
  const day = s => new Date(s * 1000).toISOString().slice(0, 10);
  const season = new Date((now + 183 * DAY) * 1000).getUTCFullYear();
  const list = await getJson(`https://match.uefa.com/v5/matches?competitionId=1&seasonYear=${season}&phase=ALL&order=ASC&offset=0&limit=200&fromDate=${day(now - 7 * DAY)}&toDate=${day(now + 30 * DAY)}`);
  if (!Array.isArray(list)) throw new Error("unexpected answer");
  return list.map(x => ({
    name: `${canonicalName({ name: x.homeTeam?.internationalName })} v ${canonicalName({ name: x.awayTeam?.internationalName })}`,
    k: Math.floor(Date.parse(x.kickOffTime?.dateTime) / 1000), status: String(x.status || "").toUpperCase(),
    score: String(x.status || "").toUpperCase() === "FINISHED" && Number.isInteger(x.score?.total?.home) && Number.isInteger(x.score?.total?.away) ? x.score : null
  })).filter(x => Number.isFinite(x.k));
}

/* Decides the kick-off time to publish. Returns null to leave the match alone. */
function safeKickoff(m, fx, old, uefa, now, problems, changes){
  const name = pairName(m), soon = fx.k > now - 3 * HOUR && fx.k < now + 14 * DAY;
  const u = (uefa || []).filter(x => x.name === name && Math.abs(x.k - fx.k) < 10 * DAY).sort((a, b) => Math.abs(a.k - fx.k) - Math.abs(b.k - fx.k))[0];
  let k = u ? u.k : fx.k;
  if (u && u.k !== fx.k) changes.push(`${name}: UEFA says ${when(u.k)}, other source said ${when(fx.k)}; using UEFA`);
  if (!u && uefa && soon){
    problems.push(`${name} on ${when(fx.k)} was not found in UEFA's list`);
    if (!old) return null;
  }
  if (!uefa && fx.k > now && fx.k < now + DAY) problems.push(`${name} starts within a day but UEFA's list could not be checked`);
  const started = STARTED.has(fx.status) || (u && STARTED.has(u.status));
  if (started && k > now) k = old && old.k <= now ? old.k : now - 1;
  if (!started && old && old.k <= now && k > now && !u){
    problems.push(`${name}: a later time was offered after kick-off without UEFA confirming it; kept locked`);
    k = old.k;
  }
  if (old && old.k !== k) changes.push(`${name}: kick-off moved from ${when(old.k)} to ${when(k)}`);
  return { k, started, verified: !!u, score: u?.score || null };
}

/* Decides which score to save, if any. Without a final score from UEFA, a new
   score waits up to 6 hours and is then saved and reported. A shoot-out may be
   counted in the other source's score, so both ways of counting are accepted. */
function safeResult(name, rr, old, uefa, k, now, problems){
  const same = r => { const t = uefa.total, p = uefa.penalty; return (r.h === t.home && r.a === t.away) || (!!p && r.h === t.home + p.home && r.a === t.away + p.away); };
  const text = r => `${r.h}-${r.a}`, official = uefa && `${uefa.total.home}-${uefa.total.away}`;
  let out = rr && (!old || old.src === "auto") ? rr : null;
  if (out && uefa && !same(out)){
    if (!old) problems.push(`${name}: result not saved, football-data says ${text(out)} but UEFA says ${official}`);
    out = null;
  } else if (out && !uefa && old && text(out) !== text(old)){
    problems.push(`${name}: the site has ${text(old)} but football-data now says ${text(out)}; not changed because UEFA could not confirm it`);
    out = null;
  } else if (out && !uefa && !old){
    if (k > now - 6 * HOUR){ say(`${name}: ${text(out)} is waiting for UEFA's final score`); out = null; }
    else problems.push(`${name}: ${text(out)} was saved without UEFA confirming it`);
  }
  if (!out && old && uefa && !same(old)) problems.push(`${name}: the site has ${text(old)} but UEFA says ${official}; please correct it`);
  return out;
}

async function getJson(url,opts={}){
  const r=await fetch(url,opts), txt=await r.text();
  if(!r.ok) throw new Error(`${r.status} ${txt.slice(0,500)}`);
  return txt?JSON.parse(txt):null;
}

async function main(){
  const rawToken=process.env.FOOTBALL_DATA_TOKEN||"";
  const tokenMatches=rawToken.match(/[A-Za-z0-9_-]{20,}/g)||[];
  const token=(tokenMatches[tokenMatches.length-1]||rawToken.replace(/\s+/g,"")).trim();
  const dbUrl=(process.env.FIREBASE_DB_URL||"").trim().replace(/\/$/,"");
  const dry=["1","true"].includes(String(process.env.DRY_RUN||"").toLowerCase());
  if(!token) throw new Error("FOOTBALL_DATA_TOKEN is empty");
  if(!dbUrl.startsWith("https://")) throw new Error("FIREBASE_DB_URL must be https://...");

  const url=`https://api.football-data.org/v4/competitions/${COMPETITION}/matches`;
  say("requesting active Champions League season");
  const data=await getJson(url,{headers:{"X-Auth-Token":token,"Accept":"application/json"}});
  let matches=(Array.isArray(data?.matches)?data.matches:[]).filter(included);
  if(!matches.length) throw new Error("football-data returned no main-tournament Champions League matches");
  matches=repairBarcelona(matches);
  const now=Math.floor(Date.now()/1000), problems=[], changes=[];
  const {good,complete}=checkPairings(matches,problems);
  matches=good;
  let uefa=null;
  try{ uefa=await uefaMatches(now); say(`UEFA list: ${uefa.length} matches`); }
  catch(e){ say("UEFA list unavailable:",e?.message||String(e)); }

  const [existingResults,existingFixtures,existingTeams,existingPreds,existingKickoffs,meta0] = await Promise.all([
    getJson(`${dbUrl}/${ROOT}/results.json`),
    getJson(`${dbUrl}/${ROOT}/fixtures.json`),
    getJson(`${dbUrl}/${ROOT}/teams.json`),
    getJson(`${dbUrl}/${ROOT}/preds.json`),
    getJson(`${dbUrl}/${ROOT}/kickoffs.json`),
    getJson(`${dbUrl}/${ROOT}/meta.json`)
  ]);
  const results0=existingResults||{}, fixtures0=existingFixtures||{}, teams0=existingTeams||{}, preds0=existingPreds||{}, kick0=existingKickoffs||{};
  const updates={}, teamCodes=new Set(), currentFixtureIds=new Set(), byApiId=new Map();
  let resultWrites=0;

  for(const m of matches){
    const h=cleanCode(m.homeTeam),a=cleanCode(m.awayTeam);
    teamCodes.add(h);teamCodes.add(a);
    updates[`teams/${h}`]=teamPayload(m.homeTeam);
    updates[`teams/${a}`]=teamPayload(m.awayTeam);
    const fx=fixturePayload(m), old=fixtures0[fx.id];
    if(!Number.isFinite(fx.k)){ problems.push(`${pairName(m)} has no kick-off time`); currentFixtureIds.add(fx.id); continue; }
    const kick=safeKickoff(m,fx,old,uefa,now,problems,changes);
    if(!kick) continue;
    fx.k=kick.k;
    if(kick.verified) fx.checked=now;
    else if(old?.checked) fx.checked=old.checked;
    if(kick0[fx.id]&&kick0[fx.id]!==fx.k){
      if(kick.started&&kick0[fx.id]>now) updates[`kickoffs/${fx.id}`]=null;
      else if(fx.k>now-3*HOUR&&fx.k<now+14*DAY) problems.push(`${pairName(m)}: the time set by an admin (${when(kick0[fx.id])}) differs from ${when(fx.k)}`);
    }
    currentFixtureIds.add(fx.id);
    if (fx.apiId != null) byApiId.set(String(fx.apiId),fx);
    updates[`fixtures/${fx.id}`]=fx;
    const rr=safeResult(pairName(m),resultPayload(m),results0[fx.id],kick.score,fx.k,now,problems);
    if(rr){updates[`results/${fx.id}`]=rr;resultWrites++;}
  }

  if (complete) for (const [oldId,oldFx] of Object.entries(fixtures0)){
    if (!oldFx || Number(oldFx.mw)>8 || currentFixtureIds.has(oldId)) continue;
    const replacement = oldFx.apiId != null ? byApiId.get(String(oldFx.apiId)) : null;
    if (replacement && replacement.id !== oldId){
      if (preds0[oldId]) updates[`preds/${replacement.id}`] = Object.assign({},preds0[replacement.id]||{},preds0[oldId]);
      if (results0[oldId] && !results0[replacement.id]) updates[`results/${replacement.id}`] = results0[oldId];
      if (kick0[oldId] && !kick0[replacement.id]) updates[`kickoffs/${replacement.id}`] = kick0[oldId];
    }
    updates[`fixtures/${oldId}`]=null;
    updates[`preds/${oldId}`]=null;
    updates[`results/${oldId}`]=null;
    updates[`kickoffs/${oldId}`]=null;
  }
  if (complete) for (const code of Object.keys(teams0)) if (!teamCodes.has(code)) updates[`teams/${code}`]=null;

  try{
    const stData=await getJson(`https://api.football-data.org/v4/competitions/${COMPETITION}/standings`,{headers:{"X-Auth-Token":token,"Accept":"application/json"}});
    const groups=Array.isArray(stData?.standings)?stData.standings:[];
    const total=groups.find(x=>x?.type==="TOTAL")||groups.find(x=>Array.isArray(x?.table));
    if(total?.table?.length){
      for(const row of total.table){
        const code=cleanCode(row.team);
        updates[`officialStandings/${code}`]={position:Number(row.position)||0,played:Number(row.playedGames)||0,won:Number(row.won)||0,draw:Number(row.draw)||0,lost:Number(row.lost)||0,points:Number(row.points)||0,gf:Number(row.goalsFor)||0,ga:Number(row.goalsAgainst)||0,gd:Number(row.goalDifference)||0,form:row.form||"",updated:Date.now()};
      }
      say(`official standings: ${total.table.length} rows`);
    }
  }catch(e){ say("standings endpoint unavailable — local table fallback will be used:",e?.message||String(e)); }

  updates["meta/competition"]="UEFA Champions League";
  updates["meta/season"]="2026/27";
  updates["meta/apiSeasonStart"]=data?.filters?.season||data?.season?.startDate||null;
  updates["meta/lastFixtureSync"]=Date.now();
  updates["meta/fixtureCount"]=matches.length;
  updates["meta/teamCount"]=teamCodes.size;
  /* The database rules close the champion/runner-up picks at this time. */
  const md3=Object.entries(updates).filter(([p,v])=>p.startsWith("fixtures/")&&v&&v.mw===3)
    .map(([,v])=>(updates[`kickoffs/${v.id}`]||kick0[v.id]||v.k)*1000);
  if(md3.length) updates["meta/titleDeadline"]=Math.min(...md3);
  for(const x of changes) say("changed:",x);
  for(const x of problems) say("PROBLEM:",x);
  updates["meta/fixtureValidation"]=null;
  updates["meta/fixtureCheck"]={at:Date.now(),uefa:!!uefa,problems:problems.slice(0,20),
    ...(changes.length?{changes:changes.slice(0,20),changedAt:Date.now()}:{changes:meta0?.fixtureCheck?.changes||null,changedAt:meta0?.fixtureCheck?.changedAt||null})};

  say(`${matches.length} fixtures · ${teamCodes.size} teams · ${resultWrites} finished result writes`);
  const next=nextCheck([...currentFixtureIds].filter(id=>updates[`fixtures/${id}`]&&!results0[id]&&!updates[`results/${id}`])
    .map(id=>updates[`fixtures/${id}`].k),now);
  if(dry){say("DRY RUN — nothing written");return {next:null,problems};}

  const r=await fetch(`${dbUrl}/${ROOT}.json`,{method:"PATCH",headers:{"Content-Type":"application/json",...await firebaseAuthHeader()},body:JSON.stringify(updates)});
  if(!r.ok) throw new Error(`Firebase write failed ${r.status}: ${(await r.text()).slice(0,500)}`);
  say("Firebase sync complete");
  return {next,problems};
}

/* Near matches, stay alive for up to 5h20 and then ask the workflow to start
   a fresh run. Problems make the run fail, so GitHub emails the owner. */
const began=Date.now(), looping=process.env.LOOP==="1", LIMIT=5.33*HOUR*1000;
let state=null, failed=false;
for(;;){
  try{ state=await main(); failed=false; }
  catch(err){ failed=true; say("ERROR",err?.message||String(err)); }
  /* Betable prices are an extra: trouble there never stops the results. */
  try{ await updateOdds((process.env.FIREBASE_DB_URL||"").trim().replace(/\/$/,""),ROOT,firebaseAuthHeader,["1","true"].includes(String(process.env.DRY_RUN||"").toLowerCase())); }
  catch(err){ say("prices not updated:",err?.message||String(err)); }
  if(!looping||!state?.next) break;
  const wake=failed?Date.now()+HOUR/2*1000:Math.max(state.next*1000,Date.now()+1000);
  if(wake-began>LIMIT){
    /* Too long for this run: wait out most of it, then hand over. */
    await new Promise(r=>setTimeout(r,Math.max(0,began+LIMIT-Date.now())));
    break;
  }
  say("next check:",when(Math.floor(wake/1000)));
  await new Promise(r=>setTimeout(r,wake-Date.now()));
}
if(looping&&state?.next&&process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,"again=true\n");
if(failed||state?.problems?.length) process.exitCode=1;
