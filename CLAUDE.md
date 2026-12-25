# Claude Code

@AGENTS.md

The shared project rules are in `AGENTS.md`. Business rules and decisions live only there and in `docs/`; do not repeat them here.

Claude-specific notes:

- Start from `docs/review-remediation-handover.md`. Conversation history and Claude memory are not a source of truth for this project.
- Write project documents in Arabic and code identifiers and file names in English, as `AGENTS.md` section 33 requires.
- Never read or print `.env` or the contents of `.local/`. Run tests only against disposable databases (`npm run test:isolated`).
- `docs/claude-independent-review/` is a preserved historical record. Do not edit it and do not run its scripts inside this checkout.
