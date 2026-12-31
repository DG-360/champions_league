/* Local account tool. Run on your own computer, never in GitHub Actions
   (this repo's Actions logs are public).

     node accounts.mjs migrate [--apply]     give existing players real logins
     node accounts.mjs make-admin <name>
     node accounts.mjs set-password <name>   new temporary password
     node accounts.mjs delete-login <name>   after removing a player in the app
     node accounts.mjs cleanup [--apply]     delete the old public password hashes

   Needs GOOGLE_APPLICATION_CREDENTIALS and FIREBASE_DB_URL. */
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";
import { createHash, randomInt } from "node:crypto";
import { mkdirSync, appendFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [cmd, ...rest] = process.argv.slice(2);
const apply = rest.includes("--apply");
const name = rest.filter(x => x !== "--apply").join(" ");
const databaseURL = process.env.FIREBASE_DB_URL;
if (!databaseURL) throw new Error("Set FIREBASE_DB_URL first");

const emulated = !!process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (emulated !== !!process.env.FIREBASE_DATABASE_EMULATOR_HOST)
  throw new Error("Set both emulator variables or neither");
initializeApp(emulated ? { projectId: "demo-ucl", databaseURL } : { credential: applicationDefault(), databaseURL });
const auth = getAuth(), root = getDatabase().ref("cl2627");

/* Must match loginEmail() in index.html. */
const normal = n => String(n).trim().replace(/\s+/g, " ").normalize("NFC").toLowerCase();
const email = n => "u-" + createHash("sha256").update("cl2627-login::" + normal(n)).digest("hex").slice(0, 40) + "@cl2627.example.com";

const CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
const tempPassword = () => Array.from({ length: 14 }, () => CHARS[randomInt(CHARS.length)]).join("");
function savePassword(n, pw){
  const dir = join(homedir(), ".ucl-accounts"), file = join(dir, "temp-passwords.txt");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(file, `${n}\t${pw}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}
const find = p => p.catch(e => { if (e.code === "auth/user-not-found") return null; throw e; });
const getPlayers = async () => (await root.child("players").get()).val() || {};
async function playerId(){
  const hits = Object.entries(await getPlayers()).filter(([, p]) => normal(p.name) === normal(name));
  if (hits.length !== 1) throw new Error(`Found ${hits.length} players named "${name}"`);
  return hits[0][0];
}

async function migrate(){
  const players = await getPlayers(), seen = new Map();
  for (const [pid, p] of Object.entries(players)){
    if (!p?.name) throw new Error(`Player ${pid} has no name; fix this first`);
    if (pid.length > 128) throw new Error(`Player id too long: ${pid}`);
    if (seen.has(normal(p.name))) throw new Error(`Two players share the name "${p.name}"; rename one first`);
    seen.set(normal(p.name), pid);
  }
  for (const [pid, p] of Object.entries(players)){
    const old = await find(auth.getUser(pid));
    if (old){
      if (old.email !== email(p.name)) throw new Error(`${p.name}: login exists with a different email`);
      console.log(`already done: ${p.name}`); continue;
    }
    if (!apply){ console.log(`would create: ${p.name}`); continue; }
    const pw = tempPassword(), file = savePassword(p.name, pw);
    await auth.createUser({ uid: pid, email: email(p.name), password: pw });
    console.log(`created: ${p.name} (temporary password saved in ${file})`);
  }
  if (!apply) console.log("Preview only. Add --apply to create the logins.");
}

async function cleanup(){
  const players = await getPlayers(), updates = { "meta/adminHash": null };
  for (const [pid, p] of Object.entries(players)){
    if (!await find(auth.getUser(pid))) throw new Error(`${p.name} has no login yet; run migrate first`);
    updates[`players/${pid}/pw`] = null;
  }
  console.log(`${apply ? "Deleting" : "Would delete"} old hashes for ${Object.keys(players).length} players and the admin key`);
  if (apply) await root.update(updates);
}

const commands = {
  migrate, cleanup,
  "make-admin": async () => {
    const pid = await playerId();
    if (!await find(auth.getUser(pid))) throw new Error("That player has no login yet; run migrate first");
    await root.child("admins/" + pid).set(true); console.log(`${name} is now an admin`);
  },
  "set-password": async () => {
    const pid = await playerId(), pw = tempPassword(), file = savePassword(name, pw);
    await auth.updateUser(pid, { password: pw });
    console.log(`New temporary password saved in ${file}`);
  },
  "delete-login": async () => {
    const u = await find(auth.getUserByEmail(email(name)));
    if (!u) throw new Error("No login found for that name");
    if ((await root.child("players/" + u.uid).get()).exists()) throw new Error("Remove the player in the app first");
    await auth.deleteUser(u.uid); console.log("Login deleted");
  }
};
try {
  if (!commands[cmd] || (!name && !["migrate", "cleanup"].includes(cmd))) throw new Error("See the top of accounts.mjs for usage");
  await commands[cmd](); process.exit(0);
} catch (e){ console.error("ERROR:", e.message); process.exit(1); }
