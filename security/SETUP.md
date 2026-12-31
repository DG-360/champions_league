# Turning on secure login

The app moves to its own Firebase project, `cppl2027`. The live site keeps using
the old, open database until step 5.

1. **Done:** database created in locked mode, Email/Password login enabled, web key added.
2. **Publish the rules:** paste `database.rules.json` into Realtime Database → Rules.
3. **Make a service account key:** Project settings → Service accounts → Generate new
   private key. **This file is a master key.** Never put it in chat, this repo or
   OneDrive. Add its contents to GitHub as the Actions secret `FIREBASE_SERVICE_ACCOUNT`.
4. **Copy data and create logins**, in WSL, just before step 5:

       cd security && npm install
       export GOOGLE_APPLICATION_CREDENTIALS=~/ucl-service-account.json
       export FIREBASE_DB_URL=https://cppl2027-default-rtdb.firebaseio.com
       node accounts.mjs copy-old           # preview, then again with --apply
       node accounts.mjs migrate            # preview, then again with --apply
       node accounts.mjs keep-passwords     # preview, then again with --apply
       node accounts.mjs make-admin "Your Player Name"

   Players keep their old passwords. Anyone can change theirs with the 🔑 button.
5. **Merge to `main`.** Check sign-in, a prediction, admin mode and all three Actions.
   Predictions made on the old site after step 4 are not carried over.
6. Delete the key file from your computer, or keep it somewhere private.

**If something breaks after step 5,** revert the merge. The old site and data are untouched.

## Later

- Forgotten password: `node accounts.mjs set-password "Name"` saves a temporary one
  in `~/.ucl-accounts/temp-passwords.txt`
- After removing a player in the app: `node accounts.mjs delete-login "Name"`

## Still public

Names, photos and predictions can be read by anyone who queries the database
directly, including predictions before kick-off. The old database still holds the
old password hashes, which still match the logins of players who have not changed
their password, and the Premier League data. Only its owner can lock it.
