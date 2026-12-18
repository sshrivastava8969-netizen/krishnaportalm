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
| `FAST2SMS_KEY` | (optional) Fast2SMS key, only for forgot-password OTP SMS |

Tick Production, Preview and Development, then save.

## 4. Redeploy
Deployments -> latest -> **Redeploy**. (Variables are only picked up by a new deployment.)

## 5. Check
Open `https://YOUR-SITE.vercel.app/api/health` - it must show `{"ok":true,"database":"turso"}`.
If it shows an error, the message tells what is missing. Then open the site and login.

First start creates all tables and demo records (marked DEMO). Remove them in Settings -> Delete all demo data.

## Notes
- Backup: Settings -> Full backup downloads a JSON file with all your data. Also use "Export all data to Excel".
- Forgot password: OTP SMS goes to 9343071435 (change with env var `OTP_PHONE`). Without `FAST2SMS_KEY` no SMS is sent; the OTP appears in Vercel -> Logs.
- Times use Indian time (IST).
- Admin password for the very first start can be set with env var `ADMIN_PASSWORD` (only used when the database is empty).

# Run on your own computer (optional)
Node 22.13+ needed. `npm install` then `npm start`, open http://localhost:3000. Without the Turso variables it uses a local file `data/krishna.db`.
