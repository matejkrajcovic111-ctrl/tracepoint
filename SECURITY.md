# Security

tracepoint is made for a team's own network (or a VPN), not for the open internet. [INSTALL.md](docs/INSTALL.md)
describes what the installer sets up: HTTPS with the server's own certificate authority, a sandboxed system service,
and a data folder only that service can write to.

## Reporting a vulnerability

Please report it privately through GitHub: the repository's **Security** tab → **Report a vulnerability**. Do not
open a public issue for it. Include what an attacker can do, the steps to reproduce it and the version
(shown in the app's top bar).

Fixes go into the next release; the changelog names them once the release is out.
