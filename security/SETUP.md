# Turning on secure login

Nothing here is live until these steps are done, in this order.
The live site stays exposed until step 6.

1. **Back up.** Firebase → Realtime Database → Data → ⋮ → Export JSON. Also copy
   the text on the **Rules** tab into a file. Keep both private, outside this repo.
2. **Turn on logins.** Firebase → Authentication → Sign-in method → enable
   **Email/Password**. Then Project settings → General → Your apps → Web app, and
   put its `apiKey` into `FIREBASE_API_KEY` in `index.html`. This key is not secret.
3. **Give GitHub Actions access.** Firebase → Project settings → Service accounts →
   Generate new private key. In GitHub → repo Settings → Secrets and variables →
   Actions, add `FIREBASE_SERVICE_ACCOUNT` with the whole file as its value.
   **This file is a master key.** Never put it in chat, this repo or OneDrive.
4. **Create player logins** (in WSL, with the key file saved in the WSL home folder):

       cd security && npm install
       export GOOGLE_APPLICATION_CREDENTIALS=~/ucl-service-account.json
       export FIREBASE_DB_URL=https://world-cup-2026-predictio-7c7b2-default-rtdb.firebaseio.com
       node accounts.mjs migrate            # preview
       node accounts.mjs migrate --apply
       node accounts.mjs make-admin "Your Player Name"

   Temporary passwords are saved in `~/.ucl-accounts/temp-passwords.txt`. Send each
   player only their own. They change it with the 🔑 button.
5. **Merge to `main`.** Check that you can sign in and that all three Actions run.
6. **Publish the rules** from `database.rules.json`, only after comparing them with
   the current rules. They cover the whole database, including Premier League.
   Check sign-in, a prediction, admin mode and the Actions again.
7. **Delete the old password hashes:** `node accounts.mjs cleanup`, then `--apply`.
   Then delete the key file from your computer, or keep it somewhere private.

**If something breaks after step 6,** paste the old rules back. The site works
under both, but it is exposed again while the old rules are in place.

## Later

- Forgotten password: `node accounts.mjs set-password "Name"`
- After removing a player in the app: `node accounts.mjs delete-login "Name"`

## Still public

Names, photos and predictions can be read by anyone who queries the database
directly, including predictions before kick-off. The `pl2627` (Premier League)
data stays open to changes until that app gets the same fix.
