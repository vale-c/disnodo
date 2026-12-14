# Third-party notices

Disnodo is MIT licensed (see [LICENSE](../../LICENSE)). It includes work by others under their own licenses:

- [fonts.md](fonts.md): the bundled fonts, under the SIL Open Font License 1.1.
- [theme-palettes.md](theme-palettes.md): the upstream palettes behind the built-in themes.
- [agent-logos.md](agent-logos.md): the agent marks.
- [pierre-notices.md](pierre-notices.md): the diff viewer's NOTICE files.
- [shiki-grammars-notice.txt](shiki-grammars-notice.txt) and [shiki-themes-notice.txt](shiki-themes-notice.txt): the licenses of the syntax grammars and themes that the diff viewer loads through Shiki. A few grammars are GPL or LGPL; they ship unmodified, in source form, as separate files.

Each build also writes `third-party-licenses.md` next to its main and renderer bundles, with the license of every npm package they include. Packaged builds keep them as `npm-main.md` and `npm-renderer.md`, with this folder and the Disnodo license, in a `licenses` folder beside the app: `resources/licenses` on Linux and `Disnodo.app/Contents/Resources/licenses` on macOS.
