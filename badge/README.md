# Product Badge — Zoho Commerce extension (ZET + React)

The widget UI is a React app in `widget-ui/` (Vite). It builds into `app/`, the folder ZET serves and packs.
`app/` is generated: edit `widget-ui/`, never `app/` by hand (each build replaces it).

## First time

    npm run setup        # installs the ZET server deps and the React app deps

## Credentials (product listing)

The widget lists products with `GET {api_root_endpoint}/products?organization_id=…` and an
`Authorization: Zoho-oauthtoken …` header, sent through `ZFAPPS.request` (no connection), so
Zoho's servers make the call and CORS doesn't apply. The access token is renewed from a refresh
token every hour.

One server-based client (**Product Badge API**, in the developer's api-console.zoho.in) serves
every store. Its ID and secret go in `widget-ui/.env`:

    VITE_ZOHO_CLIENT_ID=1000.…
    VITE_ZOHO_CLIENT_SECRET=…

    VITE_ZOHO_REDIRECT_URI=https://productbadge-60097755866.development.catalystserverless.in/app/index.html

Each store connects once, for every admin, browser and device:

1. The widget opens on a store with no saved approval and shows **Connect with Zoho**.
2. The store's admin clicks it, signs in if asked and clicks **Accept** in the Zoho window.
3. Zoho sends that window to the callback page on Catalyst (`VITE_ZOHO_REDIRECT_URI`), which hands the
   one-time code back to the widget and closes. If the browser cut the link between the two windows, the
   page shows the code instead; the admin pastes it in the widget ("The Zoho window showed a code…").
4. The widget exchanges the code for that store's refresh token and saves it in two places:
   - Zoho's extension data store (`ZFAPPS.store` / `ZFAPPS.retrieve`, shared by everyone in the organization,
     no token or permission needed), in 20-character pieces (`pb_ap_0…`, count in `pb_ap_n`), since Zoho's docs
     cap a stored value at 20 characters. Every widget of this extension in that store reads it back, so
     **other admins, browsers and devices don't connect again**;
   - this browser's localStorage, as a quick copy (with the current access token, reused for its hour).
   **Disconnect this store** clears both and revokes the token at Zoho, so every device asks to connect.
   Anyone who can open the widget in that store uses this approval, within its scopes.

   Keep `widget.html` on zf_sdk.js **v1.0**: with v2.0, `ZFAPPS.request` only accepts Developer Portal API
   configurations ("Invalid value passed for api_configuration_key"), so every API call here fails.

If Zoho rejects a saved approval (revoked, or error 6041: the approving account isn't a member of
the store), the widget forgets it and shows Connect again.

**Callback page:** `catalyst-callback/` (`index.html`, `oauth-callback.js`, `client-package.json`), uploaded
as a zip to Catalyst → Cloud Scale → Web Client Hosting. The callback can't be a page inside the extension:
Zoho's widget host refuses pages opened outside its frame. Its address (with `/app/index.html`, since the bare
address redirects and can drop `?code=`) must be in `VITE_ZOHO_REDIRECT_URI` and, exactly the same, under the
client's Authorized Redirect URIs. After Catalyst's **Deploy to Production** the address loses `.development`:
update both and rebuild. Without `VITE_ZOHO_REDIRECT_URI` the widget falls back to `http://localhost`, where the
admin copies the address from the Zoho window and pastes it.

The client ID and secret are built into the widget's JavaScript: anyone who can open the widget
or the zip can read them. A published extension should keep the secret on a server. Only `VITE_` values
that the code reads one by one (`import.meta.env.VITE_…`) end up in the zip; never read `import.meta.env` whole.

`plugin-manifest.json → whiteListedDomains` must list `https://www.zohoapis.in` and
`https://accounts.zoho.in` (already set), or Zoho refuses the requests.

## Badges: where they are saved, how they reach the store

- **Saved in a custom module record**, so every admin, browser and device sees the same badges.
  Module `cm__in_1yjf6fp_badge_test_sigma` (Developer Portal → Build → Preferences → Custom Modules), one record
  per store: the mandatory single-line field `cf__in_1yjf6fp_empty` holds `productBadges` (marks the widget's
  record) and the multi-line field `cf__in_1yjf6fp_badge_multi_line` holds the badge data. The first save in a
  store creates the record (POST `{api_root_endpoint}/{module}`); later saves update it (PUT `…/{module_record_id}`).
  Connect asks for `ZohoCommerce.custommodules.ALL`. Override the names with `VITE_ZOHO_BADGES_MODULE`,
  `VITE_ZOHO_BADGES_FIELD`, `VITE_ZOHO_BADGES_KEY_FIELD` and `VITE_ZOHO_STORAGE_SCOPE` in `widget-ui/.env`.
  (Global fields were dropped: Zoho caps their multi-line text at 1,000 characters.)
- **Limit:** a custom-module multi-line field holds 36,000 characters. The data is stored compactly
  (badge names once, product ids without their shared prefix), so roughly 1,500–2,500 products
  with 1–3 badges fit. The header shows the percentage used; a change that wouldn't fit is refused.
  Badges of ids that match no product (deleted products) are dropped on load and saved with the next change.
- **Up to 3 badges per product.** On the storefront (and in the widget) one badge shows, plus a
  `+n` chip that opens the rest. Same layout on phones and desktop; bottom corners open upwards.
- **Badge style:** the theme's own font by default, or one of 11 Google fonts; weight, size
  (10–18px) and the corner of the image.
- **Publish to storefront** generates the header code (styles + script + the badges, embedded).
  Zoho's header-code API isn't available to extensions yet, so the admin pastes it into
  Settings → Online Store → Code → Header Code, replacing the previous `PRODUCT-BADGE` block.
  The widget warns when badges changed after the last publish.

`widget-ui/dev/storefront-test.html` (dev server only, not in the zip) imitates a product grid and
runs the generated code: `/dev/storefront-test.html?pos=top-right` (or top-left, bottom-left, bottom-right).

## Develop

Two terminals in this folder:

    npm run watch        # rebuilds app/ on every change in widget-ui/
    npm start            # ZET server at https://127.0.0.1:5000

Open https://127.0.0.1:5000 once and accept the self-signed certificate, then load the
extension in Zoho Commerce (developer mode). Reload the widget after a rebuild.

Opened directly in a browser (outside Zoho), the widget shows "Zoho did not respond" after
10 seconds; that's expected, since `ZFAPPS` only answers inside Zoho.

## Ship

    npm run pack         # builds, then `zet pack` → dist/badge.zip (only app/ + plugin-manifest.json)

After changing the callback page, zip it again (PowerShell) and upload it in Catalyst → Web Client Hosting:

    Compress-Archive -Path catalyst-callback\* -DestinationPath dist\catalyst-callback.zip -Force

## Where things are

| Path | What |
| --- | --- |
| `widget-ui/widget.html` | HTML entry; loads Zoho's SDK (`zf_sdk.js` v1.0) before the React bundle |
| `widget-ui/src/App.tsx` | The widget UI |
| `widget-ui/src/zoho.js` | Promise helpers around `ZFAPPS` (init, `getOrganization`, `zohoRequest`) |
| `widget-ui/src/auth.js` | Connect (code exchange), saved approval, access-token renewal |
| `widget-ui/src/shared.js` | The store's approval in Zoho's extension data store, shared by every device |
| `widget-ui/src/storage.ts` | Badge data: compact encoding, custom-module record read/write, storage meter |
| `widget-ui/src/products.js` | Products API, all pages; image helpers |
| `widget-ui/src/badges.ts` | Preset badges, colours, fonts, bulk edits |
| `widget-ui/src/storefrontSnippet.ts` | The code pasted into the store's Header Code |
| `widget-ui/src/mock.ts` | Sample products for previewing outside Zoho |
| `widget-ui/public/` | Copied as-is into `app/` (logo, translations) |
| `widget-ui/dev/storefront-test.html` | Dev-only storefront imitation for the generated code |
| `catalyst-callback/` | Callback page hosted on Catalyst (zip it and upload) |
| `server/`, `cert.pem`, `key.pem` | ZET's local dev server (`npm start`) and its self-signed certificate |
| `plugin-manifest.json` | Widget location and URL (`/app/widget.html`) |
