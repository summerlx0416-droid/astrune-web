# Source and rebuild information

The two runtime modules are unchanged files from the official `verovio@6.3.0`
npm package, retrieved from `https://registry.npmjs.org/verovio/-/verovio-6.3.0.tgz`
and checked against the registry's SHA-512 integrity record.

- `verovio-module.mjs`: SHA-256 `cd7c77d0738e9359b9f77956ae398556bf9949f35e4c5b3471ab3198fd660431`
- `verovio.mjs`: SHA-256 `3db61c94295aeb4983baff06b5e03b2fc0e397fa405fa2461f81427954ec874b`
- Engine version observed by an actual toolkit instance: `6.3.0-425dd7b`.

`verovio-source-425dd7b6.tar.gz` is the unchanged complete GitHub source archive:
`https://codeload.github.com/rism-digital/verovio/tar.gz/425dd7b6ba26edcecbe345c10b15586d095743d9`.
Its SHA-256 is `16b735c17609a9faf4b94880252e4dc0e402720904307b6a7879f4786ba11575`.
It includes C++ and generated sources, resources, toolkit proxy sources, CMake
configuration and `emscripten/buildToolkit`. Upstream's modular WebAssembly
build uses `./buildToolkit -m -w -H` from `emscripten` with Emscripten installed;
the `emscripten/npm` package contains its Rollup build configuration and scripts.
Use those original instructions for toolchain prerequisites and source changes.
This distribution did not perform a bit-for-bit recompilation of the npm build.

The embedded Liberation Serif is version 1.04, not an OFL 2.x font. Its preferred
SFD source has the same `Version: 1.04` and literal copyright metadata as the
embedded WOFF2. The original source comes from the official historical repository
`https://github.com/liberationfonts/liberation-1.7-fonts`, commit
`6ad02e3d9e4dade58e1554a4416cbe5ad42d050e` ("Released as version 1.04.").
All 22 original `trunk` files, including all SFD sources, Makefile and scripts,
are included without changes inside `liberation-fonts-1.04-source.tar.gz`.
Archive paths were rebased to `liberation-fonts-1.04/`; timestamps were normalized.
The Serif-Regular SFD SHA-256 is
`c10eca56d14ab42449da232aee77c036ab3b60df2c5c1b655c0a0227b9fb663c`.
The same bytes were independently checked against release-tag commit
`b2fa06aa4d23caecaac324e6e09317a4bbdf82f0`, path
`tags/liberation-fonts-1.04/src/LiberationSerif-Regular.sfd`.
The archive SHA-256 is recorded in the release's runtime manifest.

The wrapper loads the toolkit through two separate local JavaScript modules.
An interface-compatible modified module can be used in a locally served copy
of the application by replacing those files; retain the `6.3.0` compatibility
version interface or update the wrapper's explicit version check as needed.
No server credentials or proprietary server execution environment are required.
All rendering happens in a disposable browser worker. Browser printing uses
the generated, validated SVG pages and does not call a server PDF service.
