# Coding Standards

Engineering and testing standards for `notebox`. Every rule here is enforced by the compiler, Biome, or code review.

## 1. Runtime, Compiler & Quality Gate

- **Package manager & script runner:** `bun` (`bun install`, `bun run check`, `bun run test`).
- **Distribution target:** Node.js `v26.13.1` LTS (ESM).
- **TypeScript (`tsconfig.json`):** Enable `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, and `erasableSyntaxOnly`.
- **Lint & format:** Biome handles both formatting and linting.
- **Verification gate:** Run `bun run check` (`tsc --noEmit` + `biome check`) and `bun run test` (`vitest run`) after every change.

## 2. TypeScript & Boundary Validation

- **No escape hatches in production code:** Write `unknown` with type narrowing, `as const`, or `satisfies` instead of `any`, `as` type assertions, or `!` non-null assertions.
- **Types over interfaces:** Default to `type` for object shapes and unions; use union literals or `as const` objects instead of `enum` (enforced by `erasableSyntaxOnly`).
- **Parse at every boundary with Zod:** Validate all external data—YAML frontmatter (`gray-matter`), SQLite rows (`better-sqlite3`), HTTP `/api/*` payloads, and CLI inputs—with Zod schemas, and derive TypeScript types via `z.infer<typeof Schema>` so runtime validation and static types share one source of truth.

## 3. Error Handling

- **Single domain error type:** Throw `NoteboxError` with a discriminated `code` union (e.g., `'NOTE_NOT_FOUND' | 'FOLDER_NOT_FOUND' | 'CONFLICT' | 'VALIDATION_ERROR'`) from `src/core/` and `src/watcher/`.
- **Centralized adapter mapping:** Map `NoteboxError['code']` exhaustively in two places only:
  - `src/server/`: Hono `onError` handler → HTTP status code + JSON error body.
  - `src/cli/`: top-level error handler → exit code + `--json` or stderr output.

## 4. Module Boundaries & Naming

- **One-way dependency graph:**
  - `src/core/` (`Vault`) imports nothing from `watcher`, `server`, `cli`, or `web`.
  - `src/watcher/` imports only from `src/core/` (and `src/shared/`).
  - `src/server/` and `src/cli/` import from `src/core/` (and `src/watcher/` for `server`), never from each other.
  - `src/web/` imports zero Node-only modules; share pure types and Zod schemas via `src/shared/`.
- **No internal barrel files:** Expose one public entry point per deep module; import internal files directly by relative path to prevent circular dependencies.
- **Domain vocabulary:** Name files, types, functions, and tests strictly using [GLOSSARY.md](./GLOSSARY.md) (`Note`, `Folder`, `Tag`, `Attachment`, `Trash`).

## 5. Frontend Architecture (`src/web/`)

- **Pure state machines over `useState`:** Model all UI state (editor dirty/clean state, external-edit conflict banner, folder/tag/search filters, drawers, modals) as pure discriminated-union reducers (`(state, event) => nextState`).
- **No `useState`:** Keep React components as thin declarative views over `useReducer` / pure transition functions so all UI behaviour and edge cases are unit-tested directly in Vitest without a browser.

## 6. Testing Standards (`prove-it` + Vitest)

- **Runner & placement:** Use Vitest (`bun run test`) with co-located `*.test.ts` / `*.test.tsx` files. Keep fixtures local to each test file.
- **Real seams, zero FS/DB mocks:**
  - `src/core/` & `src/watcher/`: test against real `mkdtemp` directories and real `better-sqlite3`.
  - `src/server/`: test via Hono `app.request()` against a `mkdtemp` `Vault`.
  - `src/cli/`: test commands against a `mkdtemp` `Vault` and assert stdout, stderr, and exit codes.
  - `src/web/`: test pure reducer/state-machine transitions directly in Vitest.
- **Determinism:** Inject clocks, timers, and debounces at the boundary (e.g., for 30-day `Trash` purge and `updatedAt`); never use `sleep()` or depend on wall-clock time.

### The Seven `prove-it` Properties

Every test must satisfy all seven properties:

1. **It can fail:** Breaking the behaviour under test makes the test go red. Never assert on values computed by the code under test or self-fulfilling mocks.
2. **It survives change:** Bind assertions to observable behaviour, not internal helpers or file structure.
3. **It talks to the outside:** Test through the module's public seam (`Vault`, HTTP route, CLI command, reducer), never private helpers.
4. **Its expectation comes from elsewhere:** Derive expected values from the spec, issue, or a known-good literal—never from the code's current output (unless explicitly labelled `characterisation`).
5. **It covers the edges:** Test empty, huge, malformed, missing, duplicate, and boundary inputs alongside the happy path; use `test.each` tables for one behaviour with many cases.
6. **It doesn't need the world to cooperate:** Pass on a cold machine, in any order, twice in a row.
7. **When it fails, you know what broke:** Name tests by what the caller gets, test one behaviour per test, and assert exact fields or error `code`s.

### Precedence When Properties Collide

1. **Property 1 outranks everything:** a test that cannot fail proves nothing.
2. **Property 4 has no fallback:** without an external oracle, label the test `characterisation`.
3. **5 with 6:** put edge cases on the fastest deterministic seam with injected boundaries.
4. **7 yields to 5** for `test.each` tables: many named cases, one behaviour.
5. **Boundary rule:** if a test must reach inside a module to exist, fix the module boundary.
