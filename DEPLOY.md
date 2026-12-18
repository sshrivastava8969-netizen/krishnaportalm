# Deploy on Vercel (5 steps)

Login after deploy: **Krishna / Krishna@123** (change it in Settings).

Vercel cannot store files, so the data lives in a free **Turso** database (hosted SQLite).

## 1. Create the Turso database (free, 3 minutes)
1. Go to https://turso.tech and sign up (GitHub login is fine).
2. Create a database, name `krishna`, location **Mumbai (aws-ap-south-1)** (closest to Bhopal).
3. Open the database page and copy two things:
   - **Database URL** (looks like `libsql://krishna-yourname.aws-ap-south-1.turso.io`)
   - **Auth token** (click "Generate token", full access)

## 2. Upload this folder to Vercel
Push to GitHub and import the repo in Vercel (Framework preset: **Other**, no build command, no output directory), or drag-drop / `vercel` CLI.

## 3. Add Environment Variables (Vercel -> Project -> Settings -> Environment Variables)
| Name | Value |
|---|---|
| `TURSO_DATABASE_URL` | the Database URL from step 1 |
| `TURSO_AUTH_TOKEN` | the Auth token from step 1 |

Tick Production, Preview and Development, then save.

## 4. Redeploy
Deployments -> latest -> **Redeploy**. (Variables are only picked up by a new deployment.)

## 5. Check
Open `https://YOUR-SITE.vercel.app/api/health` - it must show `{"ok":true,"database":"turso"}`.
If it shows an error, the message tells what is missing. Then open the site and login.

First start creates all tables and demo records (marked DEMO). Remove them in Settings -> Delete all demo data.

## Notes
- Backup: Settings -> Full backup downloads a JSON file with all your data. Also use "Export all data to Excel".
- Times use Indian time (IST).
- Admin password for the very first start can be set with env var `ADMIN_PASSWORD` (only used when the database is empty).

# Run on your own computer (optional)
Node 22.13+ needed. `npm install` then `npm start`, open http://localhost:3000. Without the Turso variables it uses a local file `data/krishna.db`.

# Deploy on Netlify

Netlify deployment uses Netlify Database (managed PostgreSQL). Database usage can consume account credits. The default login is **Krishna / Krishna@123**; this password is publicly known, so change it immediately after deployment before entering real customer information.

## 1. Connect the repository
Import this GitHub repository into Netlify. Netlify will use `netlify.toml` to publish `public/` and route `/api/*` to the Express function.

## 2. Create and migrate the database
Enable Netlify Database for the site. Netlify automatically applies the SQL migrations in `netlify/database/migrations/` during deployment. Do this before opening the site so that the application does not try to seed an uninitialized database.

To copy local business records, obtain the production database connection string from Netlify and run the migration once from a trusted local machine:

```powershell
$env:NETLIFY_DB_URL = "your Netlify production database connection string"
npm run migrate:netlify
```

The importer refuses to write if any target application table already has data. It preserves business-record IDs and relationships, does not copy active sessions or existing user credentials, and omits old login-attempt/OTP settings. The application creates the default admin login on first start. Do not share or commit the database connection string.

## 3. Deploy and verify
Deploy the site, then open `/api/health`. It should return `{"ok":true,"database":"netlify"}`. Sign in, change the default password in Settings, and confirm the migrated records are present.
