# Undal — Standalone Multi-Vendor Real-Time Food & Grocery Delivery Platform (BSDC)

- **Public Web & iOS PWA:** `https://undal.bsdc.info.bd` (`undal-mn-bsdc`)
- **Super Admin Command Center:** `https://admin.undal.bsdc.info.bd` (`undal-admin-bsdc`)
- **License:** [PASVL_LOSDA](https://github.com/bsdc-info-bd/PASVL_LOSDA)
- **Operating Model:** 100% Browser & GitHub Actions Automation (Zero Local CLI) · Zero Demo Data · Strict $\le 700$ Lines/File

---

## 1. Zero-CLI Setup (From Any Browser / Android Tablet)

1. Open **GitHub Repository → Settings → Secrets and variables → Actions** and add the secrets listed in `undal/.env.example`.
2. **Generate Android Release Keystore (No Terminal Needed):**
   - Go to **Actions → `Undal Utility — Generate Android Release Keystore` → Run workflow**.
   - Download the `undal-generated-keystore` artifact, paste `undal-release.jks.base64.txt` into `UNDAL_ANDROID_KEYSTORE_BASE64`, and paste the SHA-256 fingerprint into `undal/web/public-app/public/.well-known/assetlinks.json`.
3. **Deploy Databases:**
   - Go to **Actions → `Undal Deploy — Supabase PostGIS & Cloudflare D1 Migrations` → Run workflow**.
4. **Deploy 12 Cloudflare Workers & 2 Cloudflare Pages Sites:**
   - Go to **Actions → `Undal Deploy — 12 Cloudflare Workers & 2 Cloudflare Pages` → Run workflow**.
5. **Download Signed Android Releases (`.apk` & `.aab`):**
   - Go to **Actions → `Undal Android — Signed Release APK & AAB Builds` → Run workflow** and download `undal-android-signed-releases` containing **Undal Customer**, **Undal Partner**, and **Undal Rider**.

---

## 2. Automated Continuous Safeguards

- **`undal-ci-tests.yml`**: Enforces the 700-line file cap, zero-placeholder check, Vitest exact paisa financial & worker contract suite, Python Pytest AI surge suite, and Kotlin unit tests on every push/PR.
- **`undal-supabase-heartbeat.yml`**: Pings Supabase every 4 days so the free-tier database never pauses.
- **`undal-weekly-invoices.yml`**: Triggers idempotent Friday (Rider) & Saturday (Vendor) settlement periods.
