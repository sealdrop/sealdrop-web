# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| Latest `main` (deployed at [sealdrop.io](https://sealdrop.io)) | Yes |
| Older commits / self-built snapshots | No |

## Reporting a Vulnerability

**Do not open a public issue or pull request for a suspected security vulnerability.**

Please report vulnerabilities confidentially using either:

1. **GitHub Private Vulnerability Reporting (preferred):** [Submit a private advisory](https://github.com/sealdrop/sealdrop-web/security/advisories/new)
2. **Email:** [security@sealdrop.io](mailto:security@sealdrop.io) (see [`security.txt`](https://sealdrop.io/.well-known/security.txt))

### What to Include

- Affected page, route, or module and browser/OS version
- Clear reproduction steps or a minimal proof of concept
- Expected security impact and any suggested mitigation

**Secret hygiene:** Never include real encryption keys, live URL fragments (`#key=`, `#sk=`, `#ot=`, `#fp=`), active drop or inbox owner links, `sdp_v1` Plus tokens, or files belonging to another person. Reproduce with dummy test data.

## Response & Disclosure

- We aim to acknowledge complete reports within **3 business days** and coordinate a fix and disclosure timeline once confirmed.
- SealDrop does not currently operate a paid bug bounty program.
- Good-faith security research following this policy and respecting user data will not face legal action from SealDrop.

## Scope

- **In scope:** Client-side cryptography (`packages/crypto`), AES-256-GCM streaming (`stream-v1`), hybrid X-Wing (`ML-KEM-768 + X25519`) and legacy P-256 receive/inbox flows, Direct P2P WebRTC encryption/signaling, URL fragment isolation, XSS/CSP/SRI bypasses, and build manifest verification (`build-manifest.json` hybrid ECDSA + ML-DSA-65 signatures).
- **Out of scope:** Volumetric DoS/DDoS against `sealdrop.io`, social engineering, phishing, physical device compromise, and vulnerabilities in third-party services outside SealDrop's control.

## Security Model

See the full architecture, cryptographic specification, and verification steps at [sealdrop.io/security](https://sealdrop.io/security).
