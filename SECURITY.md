# Security policy

## Reporting a vulnerability

Please do not report security problems in public issues.

Report them privately through **GitHub Security Advisories**: open the repository's **Security** tab and choose **Report a vulnerability**. You can also write to [info@nourddin.me](mailto:info@nourddin.me).

Please include:

- what an attacker can do, and what they need first (for example, a process running as the same user, or a malicious repository);
- the steps to reproduce it, and the ERZA version or commit;
- any logs or proof of concept, with secrets removed.

You will get an answer within a few working days. Fixes are released as soon as they are ready, and reporters are credited in the release notes unless they ask not to be.

## Supported versions

Only the latest release and the `main` branch receive security fixes.

## Scope

ERZA is a local, single-user tool. Its threat model, its guards and its known limits are described in [docs/security.md](docs/security.md). Reports about those documented limits are still welcome when you find a practical way past a guard.
