# Security policy

Report suspected security issues privately to the maintainers through GitHub's **Report a vulnerability** option when enabled. If it is unavailable, request a private reporting channel without posting sensitive details. Include the CLI version, operating system, exit code and a minimal example using fictional data.

Never attach a credential file, verification code, payment link, QR screenshot, real order, delivery address or unedited terminal transcript. Login and payment QR codes are sensitive even when printed on standard error. Order previews and confirmation commands can contain personal information.

Use a trusted terminal and protect both output streams. Avoid shell tracing, HTTP tracing and shared logs. Prefer the interactive SMS prompt or stdin. On shared machines, isolate the credential file per account, restrict access and log out after use. The file fallback is plaintext. Avoid concurrent logins or logouts using the same file.

If you suspect exposure, stop automation, revoke the affected session with `onlyflowers auth logout` on its original API origin and review your orders. If revocation cannot be confirmed, contact OnlyFlowers through a verified support channel. Deleting a local file alone cannot revoke a remote session.

Before distributing a build, review the diff and package contents, run the tests and public boundary check, and investigate dependency advisories. Pattern checks cannot establish that every possible secret has been removed.
