# Notebox

Local-first, dark-only Apple Notes alternative (`notebox` npm package) with an agent-friendly CLI and `SKILL.md`.

## Verification

Run both gates before finishing any code or test change:

```bash
bun run check   # tsc --noEmit + biome check
bun run test    # vitest run
```

## Reference docs

- **Architecture, storage, CLI, server & UI spec:** Read [docs/notebox.md](docs/notebox.md) when implementing or changing product behaviour, storage layout, or module seams.
- **Coding & testing standards:** Read [CODING_STANDARDS.md](CODING_STANDARDS.md) before writing, reviewing, or refactoring TypeScript, React state machines, or tests.
- **Domain vocabulary:** Read [GLOSSARY.md](GLOSSARY.md) when naming domain concepts, symbols, or tests (`Note`, `Folder`, `Tag`, `Attachment`, `Trash`).

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues (`atpaawej/notebox`) via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default triage label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

### UI Components

We should use only `shadcn/ui` components (`bunx --bun shadcn@latest add <component>`) for all UI elements. Never use any other component library (no HeroUI, etc.) and never hand-roll a UI component when a shadcn component exists. Always check https://ui.shadcn.com/docs/components first.

### Grilling

Ask 1 question at a time while grilling, and never use the `ask_question` tool.
