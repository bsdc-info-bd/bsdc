# Account and network restrictions

Migration `0152_account_and_network_enforcement.sql` adds private account IP history,
exact-address IP restrictions, verified-email restrictions, and the permanent-ban
controls shown on `/admin/people`.

## What is recorded

- An IP address is captured only when a signed-in member completes the session/access
  check through the BSDC Cloudflare Pages edge. The database stores exact addresses,
  first/last observation times, and an observation count. This is not device
  fingerprinting and does not establish who was physically using an address.
- IP history is only returned by `admin_person_ip_addresses` to roles with
  `security.ip.read` (currently admins and owners). The underlying tables have no
  client read/write grants.
- A permanent account ban deactivates the BSDC profile, writes a moderation and
  audit record, and blocks the verified email observed during an authenticated visit.
  New Firebase identities may still be created at Firebase itself; BSDC denies their
  profile bootstrap and database access when the email is restricted.
- IP bans apply at the BSDC Pages edge. Shared, school, workplace, carrier-grade NAT,
  VPN, and household addresses can represent many unrelated people. Review an exact
  address carefully; prefer account restrictions where possible. IP addresses can
  also change or be shared, so an IP ban is not proof of identity and is not a way to
  identify someone evading a restriction.
- The red restriction notice is a BSDC platform notice, not a court order. Reasons
  should be specific, factual, and limited to policy-relevant information. Contact
  and appeal handling remain a staff responsibility.

## Required production setup

The Pages middleware fails closed: if the client IP is missing, the signing secret is
missing/mismatched, or the signed database check is unavailable, requests receive a
no-store `503` response until enforcement can be verified. This avoids silently
allowing banned traffic during an outage, but it also means a configuration error can
make BSDC unavailable to everyone. Do not call the feature production-ready until the
following setup and smoke test are complete:

1. Apply migrations through 0152 to the production Supabase project.
2. Generate a unique secret, for example with `openssl rand -hex 32`. Do not paste it
   into chat, source control, a `VITE_` variable, or a public CI log.
3. Add that exact value as the encrypted Cloudflare Pages environment secret
   `EDGE_IP_SIGNING_SECRET` for both Preview and Production as appropriate. Redeploy.
4. In the Supabase SQL editor (as the database owner), configure the same secret:

   ```sql
   insert into public.security_edge_config (singleton, signing_secret)
   values (true, '<the same random secret>')
   on conflict (singleton) do update
     set signing_secret = excluded.signing_secret, updated_at = now();
   ```

   Keep the SQL editor private and do not save the literal value in a query history
   export or ticket. Rotate both copies together; rotating only one disables signed
   capture/checks until they match again.

5. Sign in as an account with the appropriate admin permissions. Confirm its IP
   appears in `/admin/people` after an authenticated visit. Use a test address in a
   non-production environment to verify the restriction notice and its escaping,
   then revoke the test ban through the reviewed database workflow (or remove its row
   in the controlled test database).
6. Review access logs, privacy notices, retention, and applicable legal obligations
   before enabling production collection. The current schema retains address history
   until account deletion; configure a lawful retention period before broad rollout.

The HMAC prevents a browser from inventing an IP observation or querying arbitrary
addresses through the edge RPC. Cloudflare `CF-Connecting-IP` is used as the source;
no user-supplied `X-Forwarded-For` value is trusted.

## Enforcement boundary

The Pages middleware blocks web requests from an active banned address and serves the
full-screen notice for HTML navigation. It also blocks API calls that pass through
this Pages deployment. The browser currently connects directly to Firebase and
Supabase for some services; those independently addressable providers do not receive
the Cloudflare edge decision. A determined caller may reach a public provider API
outside the website. This implementation therefore does **not** claim an absolute
network-wide block against direct provider access, alternate networks, or new email
addresses. A complete guarantee would require routing every provider operation
through an enforcement gateway or extending the provider-side authorization layer.
