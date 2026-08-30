# Plutus Desktop

Plutus Desktop packages the existing Plutus interface as one Tauri application for macOS and Windows. Both installers are built from the same frontend and finance logic.

## Current release

Version 0.4.1 is available from the [latest GitHub release](https://github.com/sachinkamath-PM/Plutus/releases/latest):

- [Windows x64 installer](https://github.com/sachinkamath-PM/Plutus/releases/latest/download/Plutus-Desktop-Windows-x64.exe)
- [macOS Apple Silicon disk image](https://github.com/sachinkamath-PM/Plutus/releases/latest/download/Plutus-Desktop-macOS-arm64.dmg)

## Current foundation

- Shared HTML, CSS, JavaScript and deterministic finance calculations.
- Tauri desktop shell with a deliberately small native capability set.
- Content Security Policy that blocks remote scripts, frames and embedded objects.
- Dedicated desktop asset directory generated from an explicit allow-list.
- macOS and Windows bundle metadata.
- Cross-platform release workflow.
- Local-account-only desktop onboarding with no demo option or seeded financial/planning records.
- Multiple selectable workspaces saved on the computer, with separate switch and delete actions.
- Reviewed CSV and Excel portfolio reconciliation with one-step undo.
- Transaction metadata, folios, institutions, units, prices, and goal mappings.
- Absolute return, XIRR, and concentration checks.
- Portable passphrase-encrypted `.plutusvault` backup and restore.
- Encrypted SQLite persistence with a workspace directory, schema migrations and ten automatic recovery revisions per workspace.
- A distinct vault key for every workspace, protected through macOS Keychain or Windows Credential Manager.
- Native backup save/open dialogs, integrity checks, and a 15-minute session lock.

The desktop stores AES-GCM encrypted workspace envelopes in SQLite. Decryption remains in the local WebView session, while each workspace's 256-bit key is retrieved from the operating-system credential store. Accounts and financial records are not synchronized to a server. The browser build retains its separate Web Crypto, IndexedDB and localStorage model, including its optional demo workspace.

Existing single-vault desktop data is migrated into the local workspace directory automatically. Portable `.plutusvault` backups remain the supported way to move a workspace between devices.

## Prerequisites

- Node.js and pnpm.
- Rust and Cargo using the stable toolchain.
- Platform build requirements from the Tauri prerequisites guide.

Windows installers should be built on Windows. macOS bundles should be built on macOS.

## Development

```bash
pnpm install
pnpm desktop:dev
```

The desktop asset preparation can be run independently:

```bash
pnpm desktop:assets
```

## Production bundles

```bash
pnpm desktop:icons
pnpm desktop:build
```

Tauri writes platform packages beneath `src-tauri/target/release/bundle/`.

## Required before public distribution

1. Add broker-specific and CAS statement adapters backed by redacted fixtures.
2. Configure an HTTPS update endpoint and signed application updates.
3. Configure Apple signing/notarization secrets and release entitlements.
4. Configure Windows code signing and verify SmartScreen behavior.
5. Add opt-in diagnostic delivery after a privacy and retention review.
6. Complete independent security, calculation, and accessibility reviews.

## Release targets

- macOS Apple Silicon is the primary macOS target.
- Windows x64 is the primary Windows target.
- macOS Intel, universal macOS and Windows ARM builds can be added when demand warrants them.
