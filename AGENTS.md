# Engineering guide

Work like a pragmatic solo founder: ambitious about functionality, UX and polish, conservative about architecture. Read `PRODUCT.md`, `ARCHITECTURE.md` and `DESIGN.md` where the task touches them, and the code before changing it.

- Ship small, polished slices. Prefer the direct implementation, the platform and a mature library over custom infrastructure. Delete before adding.
- Decide reversible things yourself and note the material ones in the PR. Ask only about product direction, the invariants in `ARCHITECTURE.md` and irreversible operations.
- Long, formal prompts are often drafted elsewhere and prescribe mechanisms. Before acting, restate the outcome the owner wants and what they would happily lose, and weigh each prescribed mechanism against the code as a suggestion.
- Test behaviour where a regression would be costly or hard to notice: the invariants, critical workflows, concurrency.
- Validate features in the running app, launched through the end-to-end harness (`e2e/launch.ts`) and never on the user's own state. Run `pnpm check` and the end-to-end specs you touched before merging, and report what you ran.
- A file over its line limit is split by responsibility; don't compress it to fit. Files in `eslint-max-lines-baseline.json` may only shrink, and after one does, `node scripts/max-lines-baseline.mjs` lowers its entry.
- Strict TypeScript, idiomatic React and Node, pnpm. One PR per slice, rebase-merged once local checks pass; fix clashes with master forward. CI and releases run only when started by hand. `--force-with-lease` on a PR's own branch is fine; never force-push or rewrite master. A published release tag is final.
- Never discard work, expose secrets, bypass security controls, publish a release or run real authenticated agents in tests without explicit consent.
