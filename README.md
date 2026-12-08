# MM Racing 333 – iPhone companion (web app)

Private companion web app for the MM Racing 333 Club Challenge Manager (Windows desktop application).
Unofficial private team software – not a Ferrari product.

* This repository contains **only the app code** (HTML, JavaScript, CSS). It contains **no data and no secrets**.
* All racing data is end-to-end encrypted (AES-256-GCM) in the owner's own OneDrive. The key exists only on the owner's PC
  and paired iPhone; it is transferred by QR code in the URL fragment, which is never sent to this web host.
* Sign-in is Microsoft's own sign-in page (OAuth 2.0 with PKCE). Tokens stay on the phone.
* Changes made on the phone are proposals; nothing is changed until the owner approves them in the desktop app.

Source of truth: `companion-web/` in the private desktop repository. Published with GitHub Pages.
