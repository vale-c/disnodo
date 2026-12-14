# Third-party notices

Disnodo is MIT licensed (see [LICENSE](../../LICENSE)). It includes work by others under their own licenses:

- [fonts.md](fonts.md): the bundled fonts, under the SIL Open Font License 1.1.
- [theme-palettes.md](theme-palettes.md): the upstream palettes behind the built-in themes.
- [agent-logos.md](agent-logos.md): the agent marks.
- [pierre-notices.md](pierre-notices.md): the diff viewer's NOTICE files.
- [shiki-grammars-notice.txt](shiki-grammars-notice.txt) and [shiki-themes-notice.txt](shiki-themes-notice.txt): the licenses of the syntax grammars and themes that the diff viewer loads through Shiki, from tm-grammars 1.32.22 and tm-themes 1.12.12.

The completion sounds are original. They were synthesised in code for Disnodo and are covered by its MIT license.

Each build also writes `third-party-licenses.md` next to its main and renderer bundles, with the license of every npm package they include. Packaged builds keep them as `npm-main.md` and `npm-renderer.md`, with this folder and the Disnodo license, in a `licenses` folder beside the app: `resources/licenses` on Linux and `Disnodo.app/Contents/Resources/licenses` on macOS.

## Copyleft components

Each ships unchanged as its own file, in Shiki's JSON form of the upstream source below. Its license text is in the Shiki notices above.

| Component | License | Source |
| --- | --- | --- |
| Ada grammar | GPL-3.0 | https://github.com/AdaCore/ada_language_server/blob/e984d2233630f0a3ea422e86bfa97b36f80fe038/integration/vscode/ada/advanced/ada.tmLanguage.json |
| AutoHotkey v2 grammar | LGPL-3.0 | https://github.com/thqby/vscode-autohotkey2-lsp/blob/60b30aa89671198bca0d3ba9777008f8c2b2983e/syntaxes/ahk2.tmLanguage.json |
| BIRD2 grammar | MPL-2.0 | https://github.com/bird-chinese-community/BIRD-tm-language-grammar/blob/42fec06af41a569aa4c7d055ed9751603354b5e4/grammars/bird2.tmLanguage.json |
| Gnuplot grammar | GPL-3.0 | https://github.com/MarioSchwalbe/vscode-gnuplot/blob/c62c1a61c9b6b4658b43d76c397dc2ad43523b6a/syntaxes/gnuplot.tmLanguage |
| HCL grammar | MPL-2.0 | https://github.com/hashicorp/syntax/blob/2ec7cd10c9d6134e836bf85eb0f5aa010512bff4/syntaxes/hcl.tmGrammar.json |
| Nginx grammar | GPL-3.0 | https://github.com/hangxingliu/vscode-nginx-conf-hint/blob/49159c02fd09dce264ded7802c9499a0f09646f5/src/syntax/nginx.tmLanguage |
| Org grammar | GPL-3.0 | https://github.com/vscode-org-mode/vscode-org-mode/blob/98f123a97eca8d0cc1d9e3f313dc2a8be8f25d46/syntaxes/org.tmLanguage.json |
| Racket grammar | GPL-3.0 | https://github.com/Eugleo/magic-racket/blob/1b850db7f6e7c3ba8a1b47fe2781800a21f669a8/syntaxes/racket.tmLanguage.json |
| Terraform grammar | MPL-2.0 | https://github.com/hashicorp/syntax/blob/cc2b4d4fe389f14b8a13937f4e0d7b2811b57588/syntaxes/terraform.tmGrammar.json |
| Aurora X theme | GPL-3.0 | https://github.com/marqu3ss/Aurora-X/blob/118727efadf48872adcd81f6c00be580097d6592/themes/Aurora%20X-color-theme.json |

Four Shiki grammars, DAX, Dream Maker, GLSL and Tcl, come with no license from their authors, so builds replace them with empty grammars (`electron.vite.config.ts`). Their diffs lose those grammars' highlighting, and nothing else changes.
