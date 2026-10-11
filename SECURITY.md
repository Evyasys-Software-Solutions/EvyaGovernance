# Security Policy

## Reporting a vulnerability
Please **do not open a public issue** for a security problem. Email **business@evyasys.com** with the subject "Evyasys security", or use GitHub's private
[security advisory](https://github.com/Evyasys-Software-Solutions/EvyaGovernance/security/advisories/new) form. Include the version, steps to reproduce and the impact.
We acknowledge reports within 3 working days and aim to ship a fix or mitigation quickly.

## What is in scope
- Anything that could write to production or an unregistered environment through `/evyasys:Qa`
- Credential handling (`~/.evyasys/credentials`), logging or leakage of tokens
- Command or path injection through agent output, documents or settings
- The generated guard hook and the wiring written into `CLAUDE.md` and `.claude/`

## Supported versions
Only the latest release receives fixes — run `/evyasys:Update`.
