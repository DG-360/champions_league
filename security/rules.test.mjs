/* Attack tests for database.rules.json. Local emulators only:
     firebase emulators:start --project demo-ucl   (in this folder)
     node rules.test.mjs */
const DB = "http://127.0.0.1:9000", NS = "ns=demo-ucl-default-rtdb";
const AUTH = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts";
const sec = d => Math.floor(Date.now() / 1000) + d, png = "data:image/png;base64,AAAA";
const call = async (method, path, body, tok) => (await fetch(`${DB}/${path}.json?${NS}` + (tok && tok !== "owner" ? `&auth=${tok}` : ""), {
  method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: tok === "owner" ? { Authorization: "Bearer owner" } : {} })).status;
const signUp = async () => {
  const r = await fetch(`${AUTH}:signUp?key=x`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `t${Math.random().toString(36).slice(2)}@x.example.com`, password: "password1", returnSecureToken: true }) });
  const j = await r.json(); return { id: j.localId, tok: j.idToken };
};
const [A, B, ADM, NEW, GONE] = await Promise.all([1, 2, 3, 4, 5].map(signUp));
const P = "-Oabcdefghijklmnopqr", P2 = "-Oabcdefghijklmnopqs", P3 = "-Oabcdefghijklmnopqt", P4 = "-Oabcdefghijklmnopqu";
const seed = await call("PUT", "cl2627", {
  players: { [A.id]: { name: "Ann", ci: 1, joined: 1, pw: "old" }, [B.id]: { name: "Bob", ci: 2, joined: 1 }, [ADM.id]: { name: "Adm", ci: 3, joined: 1 } },
  admins: { [ADM.id]: true }, removed: { [GONE.id]: true }, meta: { titleDeadline: Date.now() + 9e6 },
  teams: { ARS: ["Arsenal"], RMA: ["Real"], PSG: ["Paris"] }, fans: { [A.id]: "ARS", [B.id]: "PSG" },
  fixtures: { open: { id: "open", h: "ARS", a: "RMA", k: sec(9000) }, late: { id: "late", h: "ARS", a: "RMA", k: sec(-10) },
    moved: { id: "moved", h: "ARS", a: "RMA", k: sec(9000) }, done: { id: "done", h: "ARS", a: "RMA", k: sec(9000) } },
  kickoffs: { moved: sec(-10) }, results: { done: { h: 1, a: 0 } },
  preds: { late: { [A.id]: { h: 1, a: 1 } } },
  fanzone: { open: { posts: { [P2]: { p: B.id, text: "hi", t: 1 } }, reactions: { [P2]: { [A.id]: "🔥" } } } }
}, "owner");
if (seed !== 200) { console.error("could not seed emulator", seed); process.exit(1); }

let bad = 0, n = 0;
async function t(ok, label, method, path, body, who){
  const s = await call(method, "cl2627" + (path && "/" + path), body, who && who.tok), pass = (s === 200) === ok;
  n++; if (!pass) bad++;
  if (!pass) console.log(`FAIL ${label}: expected ${ok ? "allow" : "deny"}, HTTP ${s}`);
}
const now = { ".sv": "timestamp" }, post = (p, text = "yo") => ({ p: p.id, text, t: now });
// strangers
await t(true, "public read", "GET", "players");
for (const [p, v] of [["", { x: 1 }], [`players/${A.id}/name`, "x"], [`preds/open/${A.id}/h`, 1], ["results/open", { h: 1, a: 0 }],
  ["meta/adminHash", "x"], ["admins/x", true], ["crests/ARS", png], ["fixtures/open/k", 1], [`players/zz`, { name: "Eve", ci: 1, joined: 1 }]])
  await t(false, "anonymous " + p, "PUT", p, v);
await t(false, "anonymous wipe", "DELETE", "");
// predictions
await t(true, "own pred", "PUT", `preds/open/${A.id}/h`, 2, A);
await t(true, "clear own pred", "DELETE", `preds/open/${A.id}/h`, undefined, A);
await t(false, "other's pred", "PUT", `preds/open/${B.id}/h`, 2, A);
await t(false, "late pred", "PUT", `preds/late/${A.id}/h`, 2, A);
await t(false, "moved kickoff", "PUT", `preds/moved/${A.id}/h`, 2, A);
await t(false, "after result", "PUT", `preds/done/${A.id}/h`, 2, A);
await t(false, "unknown match", "PUT", `preds/nope/${A.id}/h`, 2, A);
await t(false, "bad score", "PUT", `preds/open/${A.id}/h`, "<b>", A);
await t(false, "admin edits other's pred", "PUT", `preds/open/${A.id}/h`, 9, ADM);
await t(false, "no profile", "PUT", `preds/open/${NEW.id}/h`, 1, NEW);
// accounts
await t(false, "signup with extra field", "PUT", `players/${NEW.id}`, { name: "Neo", ci: 1, joined: 1, pw: "x" }, NEW);
await t(false, "signup as other id", "PUT", "players/other", { name: "Neo", ci: 1, joined: 1 }, NEW);
await t(true, "signup", "PUT", `players/${NEW.id}`, { name: "Neo", ci: 1, joined: 1 }, NEW);
await t(false, "removed player returns", "PUT", `players/${GONE.id}`, { name: "Gone", ci: 1, joined: 1 }, GONE);
await t(false, "rename", "PUT", `players/${A.id}/name`, "Bob", A);
await t(true, "own colour", "PUT", `players/${A.id}/ci`, 5, A);
await t(false, "other's colour", "PUT", `players/${B.id}/ci`, 5, A);
await t(true, "own photo", "PUT", `players/${A.id}/photo`, png, A);
await t(false, "script photo", "PUT", `players/${A.id}/photo`, 'x" onerror="alert(1)', A);
await t(false, "make self admin", "PUT", `admins/${A.id}`, true, A);
await t(false, "admin makes admin", "PUT", `admins/${A.id}`, true, ADM);
await t(false, "player sets result", "PUT", "results/open", { h: 9, a: 0 }, A);
await t(false, "own bonus points", "PUT", `pointAdjustments/${A.id}`, { points: 50 }, A);
// titles, fans
await t(true, "title pick", "PUT", `titles/${A.id}/first`, "ARS", A);
await t(false, "same club twice", "PUT", `titles/${A.id}/second`, "ARS", A);
await t(false, "other's title", "PUT", `titles/${B.id}/first`, "ARS", A);
await call("PUT", "cl2627/meta/titleDeadline", Date.now() - 1, "owner");
await t(false, "late title", "PUT", `titles/${A.id}/second`, "RMA", A);
await t(true, "fan club", "PUT", `fans/${A.id}`, "ARS", A);
await t(false, "unknown club", "PUT", `fans/${A.id}`, "XXX", A);
// fanzone
await t(true, "post", "PUT", `fanzone/open/posts/${P}`, post(A), A);
await t(false, "post as other", "PUT", `fanzone/open/posts/${P3}`, post(B), A);
await t(false, "wrong club posts", "PUT", `fanzone/open/posts/${P3}`, post(B), B);
await t(false, "script post id", "PUT", "fanzone/open/posts/" + encodeURIComponent("x');alert(1);('"), post(A), A);
await t(false, "long post", "PUT", `fanzone/open/posts/${P3}`, post(A, "x".repeat(181)), A);
await t(false, "edit post", "PUT", `fanzone/open/posts/${P}`, post(A, "changed"), A);
await t(true, "react", "PUT", `fanzone/open/reactions/${P}/${B.id}`, "❤️", B);
await t(false, "script reaction", "PUT", `fanzone/open/reactions/${P}/${B.id}`, "<b>", B);
await t(false, "delete other's post", "DELETE", `fanzone/open/posts/${P2}`, undefined, A);
const del = id => ({ [`fanzone/open/posts/${id}`]: null, [`fanzone/open/reactions/${id}`]: null });
await t(true, "author deletes post with reactions", "PATCH", "", del(P), A);
await t(true, "admin deletes post", "PATCH", "", del(P2), ADM);
// admin
await t(true, "result", "PUT", "results/open", { h: 1, a: 0, at: 1 }, ADM);
await t(true, "clear result", "DELETE", "results/open", undefined, ADM);
await t(true, "kickoff", "PUT", "kickoffs/open", sec(8000), ADM);
await t(true, "crest", "PUT", "crests/ARS", png, ADM);
await t(false, "script crest", "PUT", "crests/ARS", 'x" onerror="alert(1)', ADM);
await t(true, "clear crests", "DELETE", "crests", undefined, ADM);
await t(true, "scorer", "PUT", "scorers/s1", { n: "Kane", g: 1 }, ADM);
await t(true, "final", "PUT", "final", { first: "ARS" }, ADM);
await t(true, "model context", "PUT", "modelContext/open", { a: 1 }, ADM);
await t(true, "award points", "PUT", `pointAdjustments/${A.id}`, { points: 5, at: 1, reason: "x" }, ADM);
await t(false, "award twice", "PUT", `pointAdjustments/${A.id}`, { points: 9, at: 1, reason: "x" }, ADM);
await call("PUT", `cl2627/fanzone/open/posts/${P4}`, { p: A.id, text: "x", t: 1 }, "owner");
await t(true, "remove player", "PATCH", "", { [`players/${A.id}`]: null, [`removed/${A.id}`]: true, [`titles/${A.id}`]: null,
  [`boots/${A.id}`]: null, [`fans/${A.id}`]: null, [`preds/late/${A.id}`]: null, [`preds/open/${A.id}`]: null, ...del(P4),
  [`fanzone/open/reactions/${P2}/${A.id}`]: null }, ADM);
await t(false, "removed player predicts", "PUT", `preds/open/${A.id}/h`, 1, A);
// other apps
n++; if (await call("PUT", "pl2627/test", 1) !== 200) { bad++; console.log("FAIL pl2627 should stay as it was"); }
n++; if (await call("PUT", "other/test", 1) === 200) { bad++; console.log("FAIL unknown root should be closed"); }
console.log(`${n - bad}/${n} passed`); process.exit(bad ? 1 : 0);
