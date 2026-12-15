# Contributing to Gnoril

Thank you for your interest in contributing to Gnoril!

## Prerequisites

- **Node.js 22+** (matching CI) and `npm`
- Native build tools for `better-sqlite3` (Python and a C++ compiler/toolchain on your OS)

## Branching & Pull Request Workflow

- **`staging`** is the active integration branch. **Please open all pull requests against `staging`**, not `main`.
- **`main`** is the stable release branch. Maintainers periodically merge `staging` into `main` for releases.

### Steps

1. Fork the repository and clone your fork.
2. Create a branch from `staging`:
   ```bash
   git checkout staging
   git pull origin staging
   git checkout -b feat/short-description
   ```
   Use a clear prefix such as `feat/`, `fix/`, `docs/`, `refactor/`, or `ci/`.
3. Make focused, self-contained changes.
4. Run the local checks before pushing:
   ```bash
   npm run typecheck
   npm run build
   node --test scripts/test-markdown-citations.mjs
   ```
5. Commit your changes using [Conventional Commits](https://www.conventionalcommits.org/) (e.g., `fix(reader): keep EPUB highlights current after navigation`).
6. Open a pull request targeting **`staging`**, describe what changed and why, and link any related issue (e.g., `Closes #123`).

## Review & CI Requirements

- All PRs must pass the **Typecheck & Build** CI check.
- At least **1 approving review** and **all review threads resolved** are required before merging.

## Reporting Issues

- Search existing issues before opening a new one.
- Include your OS, Gnoril version, steps to reproduce, and any relevant logs or screenshots.

## Security

Please do **not** report security vulnerabilities in public issues. Email `hello@gnoril.com` or use GitHub Security Advisories instead.

## License

By contributing, you agree that your contributions will be licensed under the [LICENSE](LICENSE).
