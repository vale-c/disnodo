# Engineering guide

Work like a pragmatic solo founder. Be ambitious about functionality, UX and polish, and conservative about architecture. Before you change code, read it, and read `PRODUCT.md`, `ARCHITECTURE.md` and `DESIGN.md` where the task touches them.

- Ship small, polished slices. Prefer the direct implementation, the platform and a mature library over custom infrastructure. Delete before you add.
- Decide reversible things yourself, and note the material ones in the PR. Ask only about product direction, the invariants in `ARCHITECTURE.md` and irreversible operations.
- Long, formal prompts are often drafted elsewhere and prescribe mechanisms. Before you act, restate the outcome the owner wants and what they would happily lose. Treat each prescribed mechanism as a suggestion, and weigh it against the code.
- Test behaviour where a regression would be costly or hard to notice: the invariants, critical workflows and concurrency.
- Validate features in the running app. Launch it with `launchApp` from `e2e/launch.ts`, never on the user's own state. Before you merge, run `pnpm check` and the end-to-end specs you touched, and report what you ran.
- Show a visual change with light and dark screenshots taken through `launchApp`, never of your own desktop or state. Commit them under `.github/<topic>-review/` in the PR, link them in its description by that commit's SHA, and remove them in a later commit of the same PR so master's tree stays clean.
- Split a file over its line limit by responsibility. Don't compress it to fit. A file listed in `eslint-max-lines-baseline.json` may only shrink. After it shrinks, run `node scripts/max-lines-baseline.mjs` to lower its entry.
- Use strict TypeScript, idiomatic React and Node, and pnpm.
- Open one PR per slice, and rebase-merge it once local checks pass. Fix clashes with master forward. Once the repository is public, CI checks pull requests and master on Linux; the full suite and macOS run on demand. Version tags on master trigger the release workflow, which prepares a draft.
- Use `--force-with-lease` only on a PR's own branch. Never force-push or rewrite master. A published release tag is final.
- Never discard work, expose secrets, bypass security controls, publish a release or run real authenticated agents in tests without explicit consent.
