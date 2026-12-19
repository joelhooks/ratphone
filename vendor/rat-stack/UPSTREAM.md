# Rat Stack capability package

Ratphone uses [`packages/capability` at `214f8350c2ed627fc6d7dba2e2dc7d5e830a76ca`](https://github.com/joelhooks/rat-stack/tree/214f8350c2ed627fc6d7dba2e2dc7d5e830a76ca/packages/capability) for `defineContract`, `implement`, `toToolkit`, `toCommand`, `toCodeMode` and the Node subprocess sandbox. The package is private to the upstream workspace and has no npm release. The archive carries its original manifest, TypeScript source, vectors, MIT license and compiled JavaScript. The bundle includes the license.

It is byte-identical to the archive [joelhooks/ratbox](https://github.com/joelhooks/ratbox/tree/main/vendor/rat-stack) vendors. Its SHA-256 is `d621a3adf0de6d73b26205335332de1182bb6491238e6faa19ac436a15363da9`. The pnpm lockfile also pins it by integrity, and `pnpm verify` checks the digest against this note.

## Reproduce or update

Use Node 24, pnpm, GNU tar and gzip. A normal build uses the checked-in archive.

```sh
gh repo clone joelhooks/rat-stack ../rat-stack
bash vendor/rat-stack/pack.sh ../rat-stack --check
sha256sum vendor/rat-stack/capability-214f8350.tgz
```

The script extracts the pinned Git tree in a temporary directory, compiles it, runs the upstream sandbox conformance suite and normalizes archive metadata. `--check` compares bytes without replacing the archive.

To update, review `git -C ../rat-stack diff 214f8350..NEW -- packages/capability tsconfig.base.json LICENSE`, pin the new commit in [pack.sh](pack.sh), rebuild twice and compare digests, update this note and both `package.json` dependencies, run `pnpm install`, then `pnpm verify`.
