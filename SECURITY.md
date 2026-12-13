# Security Policy

## Reporting a vulnerability

Please do **not** open a public issue for security problems.
Use GitHub's private reporting: **Security → Report a vulnerability** on this repository.
Include steps to reproduce, impact, and affected files or endpoints. You will get an acknowledgement as soon as possible.

## Scope

In scope: authentication and sessions, provider-key storage, approval flows, GitHub/Telegram/Discord/Slack integrations, and the Android app's session storage.

## Ground rules for contributors

- Never commit credentials, tokens, keystores or `.dev.vars` files.
- Never log provider keys, passwords, authorization headers or decrypted values.
- Derive the user ID only from the verified session.
- Use prepared D1 statements with bound parameters.
- Consequential or external actions must require user approval and be audited.
- Security-related agents are for defensive work on resources the user owns or is explicitly authorised to test.

If a secret is ever committed, rotate it immediately; removing it from Git history is not enough.
