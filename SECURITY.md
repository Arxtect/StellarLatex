# Security policy

## Supported versions

Security fixes go into `master` and the next release. The latest release
is supported; older ones are not.

## What counts

StellarLatex compiles untrusted documents inside a browser worker. Reports
we want to hear about include:

- a document that makes an engine read or write outside its worker's
  in-memory file system, or run code in the page;
- a document or TeX Live server answer that corrupts memory in a way that
  could be exploited, rather than just crashing the engine;
- the engine sending project files, or anything other than TeX Live file
  names, to the TeX Live server;
- weaknesses in the build or release process.

A document that makes TeX loop forever or crash the worker is a bug, not a
vulnerability; please open a normal issue.

## Reporting

Please don't report vulnerabilities in public issues.

- Use GitHub's private reporting: the repository's **Security** tab,
  **Report a vulnerability**.
- If that isn't available, open an issue titled "Security contact request",
  without details, and a maintainer will contact you privately.

Include the engine, a document or steps that reproduce it, and what an
attacker gains. Maintainers aim to confirm receipt within a week and will
credit you in the release notes unless you prefer otherwise.
