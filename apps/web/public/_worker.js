const MARKDOWN_ROUTES = {
  "/": `---
title: SealDrop — Temporary encrypted file exchange
description: Send or receive a sealed file with end-to-end encryption. No account required. Files auto-delete after use or expiry.
image: https://sealdrop.io/og-image.jpg
---

# SealDrop

Send a private file link that disappears.

SealDrop encrypts files in your browser, gives you a link to share, and deletes the file after use or expiration. No account. No storage folder to manage.

## How it works

1. Upload a file and choose an expiration rule. The default is open once.
2. Share a secure link. The decryption key lives in the URL fragment, after the \`#\`.
3. The encrypted file disappears after its download limit or expiry is reached.

## Built for files that should not linger

- Client-side encryption: files and filenames are encrypted in the browser before upload.
- No account required: exchanges work through links, with no users, passwords, or profiles.
- Temporary by design: use open-once links, short expiry windows, and optional delete links.
- Simple link exchange: send a file directly, create a temporary drop link, or share a reusable Personal Sealed Inbox (\`/to/\`) anyone can upload to without accounts.
- Privacy-first metadata: the server stores ciphertext and rounded size information, not plaintext content.
- Developer-friendly: open-source frontend, auditable browser cryptography, and a documented security design.

## Security model

SealDrop uses the Web Crypto API to encrypt files before upload. The server stores encrypted blobs. Decryption keys live in URL fragments, which browsers do not send over HTTP.

This does not remove every risk. File size and upload timing are visible, link access matters, and high-assurance users should review the source and served JavaScript.

## Key pages

- [How it works](https://sealdrop.io/how-it-works)
- [Security model](https://sealdrop.io/security)
- [Privacy policy](https://sealdrop.io/privacy)
- [Terms of service](https://sealdrop.io/terms)
- [Support](https://sealdrop.io/support)
- [Abuse and legal requests](https://sealdrop.io/abuse)
`,
  "/how-it-works": `---
title: How SealDrop works
description: Step-by-step explanation of SealDrop send and receive flows.
---

# How SealDrop Works

## Send a file

1. Pick a file from your device. Nothing leaves your machine yet.
2. Your browser generates a cryptographically random 256-bit key using the Web Crypto API.
3. The file contents and filename are encrypted with AES-GCM before any network request is made.
4. Only ciphertext and encrypted metadata are uploaded to the server.
5. You get a share link. The decryption key lives in the URL fragment, which browsers never send to servers.
6. The recipient decrypts locally in their browser.
7. The encrypted blob and metadata are deleted after first download or expiry.

## Receive mode

1. Create a drop link. Your browser generates a hybrid X-Wing (ML-KEM-768 + X25519) key pair.
2. The public key is sent to the server; the private seed stays in your browser and appears only in your owner link.
3. Share the drop link. It contains only a random ID, with no private key.
4. Uploaders encrypt files to your public key in their browsers.
5. Each file key is wrapped to your public key using X-Wing key encapsulation, HKDF-SHA-256, and AES-256-GCM.
6. The server stores only ciphertext and wrapped key material.
7. You decrypt files locally with the owner link.

## Personal Sealed Inbox (/to/)

1. Create a reusable inbox with an X-Wing (ML-KEM-768 + X25519) key pair and a separate 256-bit owner management token.
2. Share the public link (\`https://sealdrop.io/to/<id>#fp=<fingerprint>\`), QR code, or a custom domain (\`/to/@yourdomain.com\` backed by a \`_sealdrop.<domain>\` DNS TXT record). Clients verify the pinned 32-byte SHA-256 public-key fingerprint before encrypting.
3. Anyone can send encrypted files with an optional sender name, note, and upload PIN (4–32 chars, PBKDF2-HMAC-SHA256 behind a 5/15m rate limit).
4. Unlock, pause, rotate PIN, rename, or burn anytime via the private owner link (\`/to/<id>/owner#sk=...&ot=...\`) or your device Keychain vault.
5. Save your public \`/to/\` link on your Mac, iPhone, or Android device for 1-tap Send to Device pairing (stores only the public key).

## Expiry and deletion

- Send files can expire after first open, 1 hour, 1 day, or 7 days.
- Temporary receive drops can accept one file by default or up to three files.
- Personal Sealed Inbox pending files expire after 14 days (Free: 1 inbox, 50 files, 5 GiB, 2 GiB/file, 90d owner inactivity auto-pause) or 30 days (Plus: 5 inboxes, 250 files, 50 GiB, 25 GiB/file, 180d auto-pause).
- Deletion removes the encrypted blob and database record. There is no recovery.
`,
  "/security": `---
title: SealDrop security model
description: What SealDrop stores, what it never stores, and which risks it does and does not protect against.
---

# Security Model

The server should never read your file.

## Summary

- Files are encrypted before upload with AES-GCM 256-bit in your browser.
- The server receives ciphertext only.
- Plaintext filenames, MIME types, file contents, encryption keys, private keys, and URL fragments are never stored.
- Whoever holds a complete share link can decrypt the file. Treat links like passwords.

## Stored on the server

- Encrypted file blob
- Encrypted filename and MIME type
- Approximate file size, padded to a privacy bucket
- Expiry timestamp
- Random file, drop, and Personal Sealed Inbox IDs
- Personal Sealed Inbox display name, X-Wing public key, SHA-256 owner token hash, and optional salted PBKDF2 upload PIN hash
- IVs required for decryption

## Never stored on the server

- Plaintext file content
- Plaintext filename or MIME type
- Encryption keys
- Private keys
- URL fragments
- Plaintext upload PIN, inbox #sk= / #ot= / #fp= fragments, or sender names
- Exact file size or chunk count
- Any identifier linking you to a file

## Cryptographic primitives

- AES-GCM 256-bit encrypts file contents and metadata.
- All new receive drops use hybrid X-Wing (ML-KEM-768 + X25519) key encapsulation (new legacy P-256 drops are rejected by production policy).
- HKDF-SHA-256 derives wrapping keys from the KEM shared secret.
- AES-256-GCM wraps per-file keys to the receiver, bound to the drop ID as AAD.
- Symmetric operations run in Web Crypto / Apple CryptoKit; X-Wing uses a pinned implementation bundled with the app (no CDN), cross-tested against Apple CryptoKit on iOS/macOS 26+.

## Cryptographic wire specification

| Component | Specification |
| --- | --- |
| Streaming file encryption | AES-256-GCM, 10 MiB (10,485,760 B) chunks, 16 B tag/chunk, 12 B random base IV XOR'd with 64-bit big-endian chunk index |
| Receive drop KEM (v2) | X-Wing (ML-KEM-768 + X25519), 1216 B public key, 1120 B ciphertext, 32 B seed (xwing-v1.<base64url>), HKDF-SHA-256 (info="sealdrop-file-key-xwing-v1", 32 B zero salt) -> AES-256-GCM wrap (12 B IV, dropId AAD) |
| Personal Sealed Inbox | Reusable /to/:id#fp=<32B-SHA256> (43-char base64url) or _sealdrop.<domain> DNS TXT (/to/@<domain>) pinning the X-Wing public key (AAD sealdrop-file-wrap-xwing-v1:<inboxId>); 256-bit owner token stored only as SHA-256 hash; passive /owner/summary arrival checks; optional upload PIN hashed with PBKDF2-HMAC-SHA256 (100,000 iterations, 16 B salt, 5/15m rate limit); encrypted senderName & note |
| Passphrase & access codes | PBKDF2-SHA-256, 600,000 iterations, 16 B random salt -> AES-256-GCM wrap (12 B IV); access codes use 8 unambiguous chars (XXXX-XXXX) |
| Streaming integrity | Chained SHA-256 over unpadded plaintext chunks (H_0 = SHA256(c_0), H_i = SHA256(H_{i-1} \|\| c_i)) stored inside encrypted metadata |
| Device handoff codes | 6-char ID + 9-digit secret, PBKDF2-SHA-256 (100,000 iterations, 16 B salt), AES-256-GCM, single-use, 10 min TTL |
| Size padding | Standard: 4 KiB final-chunk block; Enhanced: 1 MiB ceiling; Maximum: 10 MB / 50 MB / 100 MB / 500 MB / 1 GiB random-filled buckets |
| Zero-account anti-abuse & Plus | Apple App Attest (anonymous key pruned after 90 days idle), local StoreKit 2 JWS verification against Apple Root CA - G3, 48 h bucket-scoped SHA-256 upload quotas |
| Direct P2P (WebRTC) | Double-encrypted 48 KiB AES-256-GCM chunks (HKDF-SHA-256 K_signal / K_data from 256-bit #key= fragment); SDP/ICE encrypted over ephemeral 15-min Durable Object room (zero stored file bytes; 128-bit PQ confidentiality even over classical WebRTC DTLS) |
| Build provenance | SHA-384 SRI in index.html, /checksums.txt, and /build-manifest.json dual-signed with ECDSA + ML-DSA-65 |

## Size privacy

SealDrop supports size padding. Standard mode pads the last chunk to a 4 KB boundary. Enhanced mode rounds uploads to the next 1 MB. Maximum mode rounds to fixed buckets such as 10 MB, 50 MB, 100 MB, 500 MB, or 1 GB.

## Verifying this build

Each deployment publishes verification artifacts:

- [/checksums.txt](https://sealdrop.io/checksums.txt) — SHA-256 hashes of the deployed JavaScript and CSS bundles.
- [/build-manifest.json](https://sealdrop.io/build-manifest.json) — commit, build time, and per-asset checksums, signed with both a classical ECDSA key and a post-quantum ML-DSA-65 key.
- [/build-manifest-public.pem](https://sealdrop.io/build-manifest-public.pem) — the ECDSA public key used to verify the classical signature.
- [/build-manifest-pq-public.pem](https://sealdrop.io/build-manifest-pq-public.pem) — the ML-DSA-65 public key used to verify the post-quantum signature.
- [/.well-known/security.txt](https://sealdrop.io/.well-known/security.txt) — vulnerability disclosure contact, per RFC 9116.

Verifying the manifest signature confirms it was produced by the real build pipeline and not altered in transit.

\`\`\`bash
git clone https://github.com/sealdrop/sealdrop-web && cd sealdrop-web
node scripts/verify-build-manifest.mjs https://sealdrop.io
\`\`\`

## Source

The frontend client and browser crypto code are published at [github.com/sealdrop/sealdrop-web](https://github.com/sealdrop/sealdrop-web). This repository is updated periodically rather than mirrored automatically, so the commit referenced in the signed build manifest may not match a commit there — to verify a production build, compare the code itself rather than commit hashes.

## Protects against

- Server compromise or full database dump
- R2 or D1 data leak
- Passive network observers reading plaintext payloads
- Plaintext filename leakage
- File ID enumeration

## Does not protect against

- Someone who holds the share link
- A compromised browser or malicious extension
- Traffic analysis of upload timing and transfer size
- Legal takedown requests; encrypted blobs can be deleted when required
- Cloudflare infrastructure access; Cloudflare runs the compute and storage layer

## Safe-use guidance

For highly sensitive files, use a trusted device and a browser profile with extensions disabled. SealDrop cannot protect against malware, a compromised operating system, or a malicious browser extension.

See also: [Compare SealDrop with alternatives](https://sealdrop.io/compare).
`,
  "/compare": `---
title: Compare SealDrop with alternatives
description: Side-by-side comparison of SealDrop, Wormhole, SwissTransfer, WeTransfer, Tresorit Send, Bitwarden Send, and Proton Drive.
---

# SealDrop vs. Alternatives

Honest comparison based on publicly documented specifications as of December 2026. No single tool fits every workflow.

## Side-by-side comparison

| Feature | SealDrop | Wormhole | SwissTransfer | WeTransfer | Tresorit Send | Bitwarden Send | Proton Drive |
| --- | --- | --- | --- | --- | --- | --- | --- |
| True zero-knowledge E2EE | Yes (AES-256-GCM) | Yes (AES-128-GCM) | No (server-side) | No (server-side) | Yes (AES/RSA) | Yes (AES-256) | Yes |
| Post-quantum encryption at rest | Yes (X-Wing / ML-KEM-768 drops) | No | No | No | No | No | Rolling out |
| Anonymous reverse drops | Yes (no account) | No | No | No | Paid account only | No | No |
| Personal Sealed Inbox (zero-account) | Yes (/to/ + #fp= pin, no account) | No | No | No | Paid account only | No | No |
| Zero account required | Yes (even Plus) | Yes (free) | Yes (free) | Free only | Email verify | No (paid account) | No (account) |
| Size-padding privacy | Yes (4 KB / 1 MB / buckets) | No | No | No | No | No | No |
| Native Apple apps | iOS, watchOS, macOS Notch + Android FOSS | Web only | Web only | Web & apps | Web only (Send) | Vault app | Cloud drive app |
| CLI & self-hosting | Open-source CLI + self-host | No | No | No | No | CLI (no self-host Send) | No |
| File size limit | 2 GB Free / 25 GB Plus / Unlimited P2P | 5 GB relay / 10 GB P2P | 50 GB Free | 3 GB Free | 5 GB | 500 MB (paid) | Storage quota |
| Trackers & CAPTCHA on Apple | Zero trackers · App Attest | Minimal / Web | Standard web | Ads & trackers | Email gate | Account login | Account login |

## Choose SealDrop when

- You want zero-knowledge end-to-end encryption without creating an account (even on Plus).
- You need post-quantum Receive drop links or a reusable Personal Sealed Inbox (/to/ with #fp= pinning & 1-tap pairing) anyone can upload to privately.
- You want a native macOS Dynamic Notch / menu bar utility, iOS/iPadOS/watchOS apps with App Attest (no CAPTCHA popups), and a 100% FOSS Android app.
- You care about file-size padding, CLI automation, or self-hosting.

## Choose another tool when

- You need a free 50 GB transfer and do not require end-to-end encryption: SwissTransfer.
- You need >2 GB free in a browser tab without upgrading: Wormhole.
- You want permanent synced multi-terabyte cloud storage: Proton Drive.
- You need enterprise compliance portals and audit logs: Tresorit Business.

See also: [Security model & wire specification](https://sealdrop.io/security) · [Apple apps](https://sealdrop.io/apps) · [Send a file](https://sealdrop.io/send).
`,
  "/privacy": `---
title: SealDrop privacy policy
description: What SealDrop collects, stores, and does not store.
---

# Privacy Policy

Last updated: December 24, 2026

## Operator and data controller

SealDrop is operated by Voislav Vasiljevski, IČO: 29561655, Czech Republic (registered in the Czech Trade Register). For privacy requests or data-protection questions, contact support@sealdrop.io.

## What this service stores

We minimize server-side data to what is strictly necessary to relay encrypted transfers and prevent abuse:

- Encrypted transfers: Encrypted file blobs, encrypted filenames, notes, and MIME types, approximate or padded file sizes, expiry timestamps, download counters, randomly generated file and drop IDs, and short-lived handoff payloads (10 minutes) or CLI upload grants.
- Personal Sealed Inboxes: Random inbox ID, display name, X-Wing public key, SHA-256 hash of the owner management token, optional salted PBKDF2-HMAC-SHA256 upload PIN hash, pause/inactivity timestamps, and pending encrypted files. Plaintext sender names, notes, upload PINs, and private keys are never stored.
- Ephemeral upload quota counters: Hourly and daily upload counts and byte totals keyed by a bucket-scoped SHA-256 hash derived from the client IP address, App Attest key ID, or StoreKit original transaction ID. Hashes cannot be correlated across hourly or daily buckets and are deleted after 48 hours.
- Apple App Attest public keys: For native iOS, iPadOS, and macOS apps, an anonymous hardware-backed public key (key ID, public key, bundle ID, environment, sign counter, and timestamps) used to verify genuine app instances without CAPTCHAs. Keys inactive for more than 90 days are deleted automatically.
- Optional SealDrop Pro pilot waitlist: Contact details voluntarily submitted on the waitlist form (described separately below).
- Ephemeral Direct P2P signaling rooms (only if you choose Direct P2P): Random room ID, SHA-256 hashes of short-lived host/join tokens, and expiry timestamps stored in an isolated Cloudflare Durable Object for 15–30 minutes until closed or expired. Only AES-256-GCM encrypted SDP/ICE envelopes pass through the room; zero file bytes touch SealDrop or R2. Direct P2P uses WebRTC with Cloudflare STUN (stun:stun.cloudflare.com:3478) and, when configured for strict NAT traversal, ephemeral 30-minute Cloudflare Realtime TURN credentials (relaying only double-encrypted ciphertext without plaintext or #key=). Direct connections expose peer IP addresses directly between sender and recipient—use Encrypted Relay if you need IP privacy.

## What this service does not store

- An account identity for anonymous file transfers
- Plaintext file content, filenames, or encrypted notes
- Decryption keys, private keys, or URL fragments (#key=, because browsers never transmit fragments to servers)
- Raw IP addresses in SealDrop's database (standard edge routing metadata is processed by Cloudflare)
- Apple IDs, payment card details, billing addresses, or raw StoreKit transaction IDs

## Data retention

Encrypted files and drops are deleted by automated scheduled cleanup jobs once expired, downloaded (for open-once links), or closed—typically within minutes of expiry or consumption. Personal Sealed Inbox pending files expire after 14 days (Free) or 30 days (Plus), inactive inboxes auto-pause after 90 days (Free) or 180 days (Plus) without owner activity, and burning an inbox schedules immediate deletion. Short-lived handoff codes expire after 10 minutes, CLI upload grants expire shortly after issuance, hashed upload quota rows are purged after 48 hours, App Attest keys inactive for more than 90 days are removed automatically, and inactive Pro waitlist records are deleted within 90 days. No backups of file content are maintained.

## SealDrop iOS, iPadOS & macOS apps

The native SealDrop apps for iPhone, iPad, and Mac encrypt files locally before upload and follow the same zero-knowledge model as the website:

- On-device Keychain & optional iCloud Keychain sync: Active drop owner keys, Personal Sealed Inbox owner keys, paired-device public targets, and sent-file revoke tokens are stored in your device Keychain until expiry or removal (saving #key= share links is off by default). Optional iCloud Keychain sync (beta) is off by default; if enabled, synced items are encrypted end-to-end by Apple's iCloud Keychain under Apple's privacy policy and are never sent to SealDrop servers. Preferences and any custom server URL stay locally in UserDefaults and can be wiped anytime in Settings.
- Permissions & platform features: On iOS and iPadOS, Camera access is strictly for on-device QR code scanning (frames are never recorded or uploaded), and Photos access is used only when you pick media to send. Optional Face ID, Touch ID, or Passcode lock uses Apple LocalAuthentication on-device—biometrics remain inside Apple's Secure Enclave. On macOS, the menu bar utility includes a Finder Share Extension, global hotkeys, and optional Launch at Login.
- Transfer staging & background tasks: Encrypted uploads and resumable downloads (never used for open-once files) use sandboxed temporary files that are pruned automatically. Copied links use a local-only clipboard option that clears after 2 minutes. Optional background drop refresh checks only anonymous drop IDs for encrypted file counts.
- App Attest & StoreKit 2 entitlement checks: On sealdrop.io, Apple App Attest verifies genuine app instances to avoid CAPTCHAs. When you hold SealDrop Plus, your signed StoreKit 2 transaction JWS is sent in a request header and verified locally in the Worker against Apple Root CA - G3 to apply higher upload limits; raw transaction IDs and Apple Account details are never stored.
- No tracking or telemetry: The iOS, iPadOS, and macOS apps contain no advertising, analytics, or third-party crash SDKs, matching our Apple PrivacyInfo.xcprivacy Data Not Collected declaration. Cloudflare Turnstile is used as a fallback on sealdrop.io and is bypassed for custom self-hosted servers.

Self-hosted servers: If you configure the iOS, iPadOS, or macOS app or CLI to connect to your own or a third party's self-hosted SealDrop server, that operator's privacy practices apply to requests sent to their server.

## SealDrop Pro pilot waitlist

If you voluntarily join the SealDrop Pro pilot, we store your work email, profession, document-receipt frequency, language, campaign source, and consent time. We use them only for research and the pilot. Inactive records are deleted within 90 days. You may withdraw consent at pro@sealdrop.io. This data is not linked to your encrypted transfers.

## Legal bases and international transfers (GDPR)

- Performance of a contract (Art. 6(1)(b) GDPR): Relaying encrypted transfers you initiate, managing handoff codes, and verifying SealDrop Plus entitlements.
- Legitimate interests (Art. 6(1)(f) GDPR): Operating abuse prevention, enforcing upload limits via 48-hour bucket-scoped SHA-256 hashes, App Attest verification, and Cloudflare Turnstile protection.
- Consent (Art. 6(1)(a) GDPR): Storing optional SealDrop Pro pilot waitlist submissions until you withdraw consent or 90 days of inactivity elapse.

Because Cloudflare routes traffic across its global edge network, limited HTTP metadata may be processed outside the European Economic Area under applicable safeguards such as the EU-U.S. Data Privacy Framework and EU Standard Contractual Clauses. File contents, filenames, notes, and decryption keys remain end-to-end encrypted on your device.

## Third-party services

SealDrop runs on Cloudflare infrastructure: Workers, R2 object storage, D1 database, Pages, and Turnstile. Cloudflare processes standard HTTP request metadata (IP addresses, request timing, headers) to route requests and block automated abuse. Cloudflare does not have access to encryption keys or plaintext content. See the [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/) for details on what Cloudflare retains.

For native Apple apps, Apple processes App Store purchases, subscriptions, refunds, App Attest device verification, and—only if you turn it on—iCloud Keychain sync. SealDrop never receives your Apple ID or payment details. See the [Apple Privacy Policy](https://www.apple.com/legal/privacy/) for details.

## Cookies and local browser storage

No tracking cookies are set. No third-party analytics, advertising scripts, or fingerprinting are used. The web app uses only strictly necessary functional storage on your device: localStorage for your theme, language, and optional SealDrop Plus token, sessionStorage for resumable upload progress, transient IndexedDB for PWA Share Target intake, temporary in-memory key state during an active session, and a service worker cache for offline static app assets.

## Your rights

Under the GDPR, you have the right to request access, rectification, erasure, restriction of processing, objection, or withdrawal of consent. Anonymous transfer records are not linked to your identity, so we cannot associate or look up files by person. For general privacy requests, email support@sealdrop.io; for Pro pilot waitlist records, email pro@sealdrop.io. You also have the right to lodge a complaint with your local EU supervisory authority, including the Czech Office for Personal Data Protection ([ÚOOÚ](https://uoou.gov.cz)).

## Changes to this policy

If this policy changes materially, we will update this page and its effective date. Joining the Pro pilot does not subscribe you to unrelated policy or marketing email.

## Contact

For privacy questions or GDPR requests, email support@sealdrop.io. For abuse reports or legal takedowns, see [Abuse and legal requests](https://sealdrop.io/abuse) (abuse@sealdrop.io).
`,
  "/terms": `---
title: SealDrop terms of service
description: Plain-language terms for using SealDrop.
---

# Terms of Service

Last updated: December 24, 2026

## Using this service

SealDrop is operated by Voislav Vasiljevski, IČO: 29561655, Czech Republic (registered in the Czech Trade Register). SealDrop offers a free tier with fair-use limits (up to 2 GB per file and 10 GB per day, plus 1 Personal Sealed Inbox with 50 pending files, 5 GiB storage, and 14-day per-file TTL, hourly upload, and overall storage capacity caps) alongside optional paid SealDrop Plus upgrades on Apple platforms. By using the service, you agree to these terms.

## SealDrop Plus subscriptions, Lifetime, and Tip Jar

Optional SealDrop Plus (Monthly or Yearly auto-renewable subscriptions, or Lifetime non-consumable) is a Universal Purchase across iPhone, iPad, and Mac with Family Sharing that raises limits to 25 GB per file, 100 GB per day, and 5 Personal Sealed Inboxes (250 pending files/inbox, 50 GiB storage, 30-day per-file TTL, subject to overall service capacity). Voluntary Tip Jar purchases are one-time consumables that support development and do not unlock additional features. Subscriptions automatically renew unless canceled at least 24 hours before the end of the current period, and can be managed or canceled anytime in your Apple Account settings.

All Apple App Store purchases are billed by Apple under the Apple Media Services Terms and Conditions. Refund requests and EU 14-day statutory withdrawal requests for App Store purchases are handled directly by Apple at [reportaproblem.apple.com](https://reportaproblem.apple.com). If we adjust pricing or upload limits prospectively, changes will not reduce an active paid subscription period without prior notice.

## Acceptable use

You may not use SealDrop to upload, share, or distribute:

- Content that is illegal in your jurisdiction or the Czech Republic
- Child sexual abuse material (CSAM) or any content exploiting minors
- Content that infringes the intellectual property rights of others
- Malware, exploits, or tools designed to harm systems or people
- Content that constitutes abuse, harassment, or threats toward any person
- Automated abuse, scraping, or attempts to bypass upload quotas, Turnstile, or Apple App Attest

We may throttle, temporarily pause uploads during storage capacity caps, or block abusive traffic to keep the service available for everyone.

## Content and encryption

Files uploaded to SealDrop are end-to-end encrypted. We cannot inspect their contents. This is fundamental to the service's privacy guarantees, and it means you are solely responsible for the files you upload and share.

## iOS, iPadOS, macOS apps, CLI, and self-hosted servers

These terms apply when you use the SealDrop website, command-line tool (CLI), or native iOS, iPadOS, or macOS apps to connect to sealdrop.io. Because encryption happens on your device, SealDrop cannot recover lost links, forgotten passphrases, expired files, or keys wiped from your device Keychain or iCloud Keychain.

If you connect any SealDrop app or the CLI to a custom self-hosted SealDrop server, that deployment is operated independently and is governed by its operator's terms.

## No warranty

To the extent permitted by applicable law, the service is provided as is, without warranty of uninterrupted availability, durability, or delivery. Files may be deleted earlier than their stated expiry due to technical issues or valid takedown requests. Do not use SealDrop as the sole copy of important data. Nothing here affects mandatory statutory rights that consumers cannot waive.

## Takedowns and abuse

We reserve the right to delete files by ID in response to credible abuse reports or legal requirements, without confirming or disclosing the content of any file. Because files are end-to-end encrypted we cannot inspect their contents, but we can delete them by ID.

To report abuse or send a legal request, see [Abuse and legal requests](https://sealdrop.io/abuse).

## Limitation of liability

To the maximum extent permitted by applicable law, we are not liable for loss of data, failed deliveries, or indirect damages arising from use of SealDrop. Nothing in these terms excludes or limits liability that cannot be limited under applicable law, including willful misconduct, gross negligence, injury to life or health, or mandatory EU and Czech consumer protection laws.

## Apple App Store terms

If you download SealDrop for iOS, iPadOS, or macOS from the Apple App Store, these terms are between you and Voislav Vasiljevski (SealDrop), not Apple Inc. You receive a non-transferable license to use the app on Apple-branded products you own or control in accordance with the Apple Media Services Usage Rules. Apple has no obligation to furnish maintenance, support, warranty, or handle product or legal claims relating to the apps; to the extent any warranty is not effectively disclaimed, you may notify Apple for a refund of the purchase price, if any. You represent that you are not subject to applicable sanctions or embargoes restricting use of the app. Apple and its subsidiaries are third-party beneficiaries of these terms and have the right to enforce them.

## Governing law and consumer disputes

These terms are governed by the laws of the Czech Republic, without depriving EU consumers of the mandatory consumer protections of their country of residence. Consumers in the Czech Republic may seek out-of-court dispute resolution through the Czech Trade Inspection Authority ([ČOI](https://www.coi.gov.cz)).

## Changes to these terms

These terms may be updated from time to time. Material changes affecting paid subscriptions take effect at the next renewal period or after reasonable advance notice. Continued use after changes take effect constitutes acceptance.

## Contact

Questions about these terms? Visit our [Support page](https://sealdrop.io/support) (support@sealdrop.io), review our [Privacy policy](https://sealdrop.io/privacy), or report abuse via [Abuse and legal requests](https://sealdrop.io/abuse) (abuse@sealdrop.io).
`,
  "/support": `---
title: SealDrop support
description: Help, FAQs, and contact details for the SealDrop website, iPhone/iPad app, macOS app, and CLI.
---

# SealDrop Support

Troubleshooting for the SealDrop website, iPhone/iPad app, macOS menu bar app, and CLI. Because transfers are end-to-end encrypted, we can help with the apps and service—never with recovering decryption keys or inspecting file contents.

## Common questions

- Can you recover a lost link, passphrase, or deleted file? No. Decryption keys stay in the URL fragment (#key=) or on your device and are never sent to our servers. Expired files, open-once downloads, and wiped Keychain entries cannot be restored.
- How do links open in the SealDrop Apple apps? Tap any SealDrop share or drop link on iPhone, iPad, or Mac to open it directly in the app (or use the Open in SealDrop app banner on the web page). You can also paste a link, enter a handoff code, or scan a QR code inside the app.
- How do I manage keys, iCloud Keychain sync, or wipe my vault? Open Settings (gear icon) in SealDrop on iPhone, iPad, or Mac to toggle Face ID / Touch ID lock, auto-clear clipboard, optional iCloud Keychain sync (beta, off by default), custom self-hosted server URL, or wipe stored keys immediately.
- How do I manage or refund a SealDrop Plus subscription? Subscriptions are billed through Apple. Manage or cancel SealDrop Plus anytime in your Apple Account Subscriptions settings (at least 24 hours before renewal). Refund and EU 14-day withdrawal requests are handled directly by Apple at reportaproblem.apple.com.
- What happens if a large upload or download is interrupted? On iPhone, iPad, and Mac, SealDrop keeps staged upload progress so you can resume without restarting. Downloads support resume for multi-download links (open-once downloads are never cached for resume).
- How do Personal Sealed Inboxes and 1-tap device pairing work? Create a Personal Sealed Inbox on Receive to get a reusable public link (/to/<id>#fp=...) and a private owner recovery link (/to/<id>/owner#sk=...&ot=...). Anyone can send you X-Wing encrypted files (optionally PIN-protected), while only your owner link can decrypt, pause, rotate the PIN, or burn it. Saving your public /to/ link on another device enables 1-tap Send to Device transfers with zero decryption keys on the sender.

## Contact & reporting

- General help, bug reports, privacy requests, or Apple app questions: support@sealdrop.io (do not include #key= fragments, passphrases, or owner keys).
- Public issue tracker: [github.com/sealdrop/sealdrop-web/issues](https://github.com/sealdrop/sealdrop-web/issues)
- Abuse, malware, or legal requests: [Abuse and legal requests](https://sealdrop.io/abuse)

## Documentation & legal

- [How it works](https://sealdrop.io/how-it-works)
- [Security model](https://sealdrop.io/security)
- [Privacy policy](https://sealdrop.io/privacy)
- [Terms of service](https://sealdrop.io/terms)
`,
  "/abuse": `---
title: SealDrop abuse and legal requests
description: How SealDrop handles abuse reports and legal requests for an end-to-end encrypted service.
---

# Abuse And Legal Requests

## What we can do

Upon receiving a credible abuse report or valid legal request, we can:

- Delete a file or drop by its random ID
- Prevent new uploads to a specific drop link

We aim to act on credible reports within 48 hours of receipt.

## What we cannot do

SealDrop is end-to-end encrypted. Before a file leaves a sender's device, it is encrypted with a key that only the recipient holds. The key is never transmitted to our servers.

This means:

- We cannot inspect the contents of any file
- We cannot decrypt files on request
- We cannot identify who uploaded a file or who holds a share link
- We cannot confirm or deny whether a specific file ID contains certain content

Deleting a file by ID removes the encrypted blob and its database record. If the recipient has already downloaded the file, deletion has no effect on their copy.

## What to include in a report

- The full URL of the file or drop link being reported. The random ID is all we need. Do not include any URL fragment, because that is the private decryption key.
- A brief description of the concern.
- For legal requests: the applicable law or order and jurisdiction.

## Contact

Send reports and legal requests by email to abuse@sealdrop.io.

We do not maintain a bug bounty programme, but responsible disclosure of security vulnerabilities is welcome at the same address.

## Transparency

Requests that ask us to do something technically impossible, such as decrypting a file or identifying a user, will receive an honest response explaining why we cannot comply. This is a consequence of how the encryption works.
`,
  "/apps": `# SealDrop for iOS, iPadOS & macOS

Native Apple apps for temporary end-to-end encrypted file exchange. No account required.

## Highlights

- iPhone, iPad & Apple Watch (iOS 26+): Share Sheet, Dynamic Island and Live Activities, background transfers, Apple Watch QR companion, Personal Sealed Inbox with 1-tap Send to Device pairing, native QR scanning, Universal Links (/s/, /r/, /to/), Face ID / Touch ID vault, and App Attest verification without CAPTCHA popups.
- macOS Menu Bar & Dynamic Notch (macOS 26+): Dynamic Notch & menu bar drag-and-drop with live controls, Finder Share Extension, global hotkeys (⌥⌘S / ⌥⌘⇧S / ⌥⇧⌘D), Personal Sealed Inbox & 1-tap pairing, Touch ID vault lock, and optional iCloud Keychain sync across Apple devices.
- Android (Android 8+, 100% FOSS): Share Sheet, Foreground Service streaming uploads, post-quantum X-Wing drops & Personal Sealed Inbox with 1-tap pairing in Android Keystore, local CameraX + ZXing QR scanner, verified App Links (/s/, /r/, /to/), zero Google Play Services / ML Kit / telemetry, and signed direct APKs via GitHub Releases / Obtainium (https://github.com/sealdrop/sealdrop-android/releases/latest).

## Free vs. SealDrop Plus

- Max file size: 2 GB (Free) vs. 25 GB (SealDrop Plus)
- Daily upload volume: 10 GB/day (Free) vs. 100 GB/day (SealDrop Plus)
- Hourly uploads: 25/hour (Free) vs. 100/hour (SealDrop Plus)
- Personal Sealed Inbox: 1 inbox, 50 pending files, 5 GiB, 14d TTL (Free) vs. 5 inboxes, 250 files, 50 GiB, 30d TTL (SealDrop Plus)
- Encryption: AES-GCM-256 + hybrid X-Wing (ML-KEM-768 + X25519) on both tiers
- Account required: None on both tiers (Plus entitlements are verified cryptographically via StoreKit 2 JWS)
- Platforms: Web, CLI, iOS, macOS, Android (Free); Universal Purchase across iPhone, iPad, and Mac with Family Sharing (SealDrop Plus)

For permanent branded client drop portals (in development), see [SealDrop Pro](https://sealdrop.io/pro).
`,
  "/pro": `---
title: Pricing & SealDrop Pro
description: Zero-account encrypted file exchange plans — Free, SealDrop Plus, and SealDrop Pro branded client intake portals.
---

# Pricing & SealDrop Pro

Zero-account encryption. Pick the limit you need.

## Plans

### Free — $0 forever
- 2 GB encrypted Relay (10 GB/day)
- Personal Sealed Inbox (50 files, 5 GiB, 14d TTL)
- Unlimited Direct P2P (double-encrypted WebRTC, no server size cap)
- X-Wing post-quantum temporary drops
- Burn confirmation & XSS-safe in-browser previews
- Open-source CLI & self-hosting
- Zero accounts

### SealDrop Plus — $2.99/mo · $19.99/yr · $49.99 lifetime (Live today)
- 25 GB encrypted Relay (100 GB/day, 100 uploads/hour)
- 5 Personal Sealed Inboxes (250 files, 50 GiB, 30d TTL)
- Native iPhone, iPad, Apple Watch & macOS Dynamic Notch (Universal Purchase with Family Sharing)
- Accountless StoreKit 2 + offline Ed25519 sdp_v1 tokens for Web & CLI
- Unlimited Direct P2P
- Zero accounts

### SealDrop Pro — €12/mo or €99/yr proposed (Early access)
- Permanent branded client intake portal (sealdrop.io/drop/your-firm or custom domain)
- Custom logo & welcome instructions
- Post-quantum X-Wing E2EE with zero client accounts
- Zero-knowledge upload notifications & delivery receipts
- Extended 30–90 day retention & team inboxes
- Built for accountants, tax advisors, law offices, healthcare clinics, agencies, and security teams

Request early access at [sealdrop.io/pricing#pilot](https://sealdrop.io/pricing#pilot) or email pro@sealdrop.io.
`,
};

MARKDOWN_ROUTES["/pricing"] = MARKDOWN_ROUTES["/pro"];

function acceptsMarkdown(accept) {
  if (!accept) return false;

  return accept.split(",").some((part) => {
    const [mediaType, ...params] = part.trim().toLowerCase().split(";").map((value) => value.trim());
    if (mediaType !== "text/markdown") return false;

    const q = params.find((param) => param.startsWith("q="));
    return !q || Number.parseFloat(q.slice(2)) > 0;
  });
}

function normalizeMarkdownPath(pathname) {
  if (pathname !== "/" && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname;
}

function tokenCount(markdown) {
  return String(markdown.match(/\S+/g)?.length ?? 0);
}

function markdownResponse(markdown, request) {
  const headers = new Headers({
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "Content-Signal": "ai-train=yes, search=yes, ai-input=yes",
    "Referrer-Policy": "no-referrer",
    "Vary": "Accept",
    "X-Content-Type-Options": "nosniff",
    "X-Markdown-Tokens": tokenCount(markdown),
  });

  return new Response(request.method === "HEAD" ? null : markdown, { headers });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function notFoundResponse(request) {
  return new Response(request.method === "HEAD" ? null : "Not found\n", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function isMachineDiscoveryPath(pathname) {
  return pathname.startsWith("/.well-known/")
    || pathname === "/auth.md"
    || pathname === "/openapi.json"
    || pathname === "/.well-known";
}

function isDotfileOrBuildArtifact(pathname) {
  const segments = pathname.split("/");
  const filename = segments[segments.length - 1] ?? "";
  if (filename.startsWith(".")) return true;
  if (segments.includes(".env") || segments.includes(".git")) return true;
  if (filename.endsWith(".map") || filename.endsWith(".ts") || filename.endsWith(".tsx")) return true;
  if (filename === "package.json" || filename === "vite.config.ts" || filename === "wrangler.toml") return true;
  return false;
}

function isStaticAssetPath(pathname) {
  return pathname.startsWith("/assets/")
    || pathname.startsWith("/fonts/")
    || pathname.startsWith("/locales/");
}

function isHtmlFallback(response) {
  return response.headers.get("Content-Type")?.toLowerCase().includes("text/html");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.hostname === "www.sealdrop.io") {
      const redirectUrl = new URL(url.pathname + url.search, "https://sealdrop.io");
      return Response.redirect(redirectUrl.href, 301);
    }

    if (url.pathname === "/api" || url.pathname === "/api/") {
      return jsonResponse({ error: "not found" }, 404);
    }

    if ((request.method === "GET" || request.method === "HEAD") && acceptsMarkdown(request.headers.get("Accept"))) {
      const markdown = MARKDOWN_ROUTES[normalizeMarkdownPath(url.pathname)];
      if (markdown) return markdownResponse(markdown, request);
    }

    const response = await env.ASSETS.fetch(request);
    if (isMachineDiscoveryPath(url.pathname) && isHtmlFallback(response)) return notFoundResponse(request);
    if (isDotfileOrBuildArtifact(url.pathname) && isHtmlFallback(response)) return notFoundResponse(request);
    if (isStaticAssetPath(url.pathname) && isHtmlFallback(response)) return notFoundResponse(request);

    return response;
  },
};
