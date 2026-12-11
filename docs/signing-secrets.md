# Release signing (public repo — no secrets here)

Playback-player release APKs/AABs are signed with a dedicated **RELEASE** keystore (RSA 4096).

## GitHub Actions secrets (set by repo owner)

| Secret | Content |
| --- | --- |
| `RELEASE_KEYSTORE_B64` | Base64 of the `.jks` file (`base64 -w0 playback-player-release.jks`) |
| `RELEASE_KEYSTORE_PASSWORD` | Keystore password |
| `RELEASE_KEY_ALIAS` | Key alias (`playback-player`) |
| `RELEASE_KEY_PASSWORD` | Key password |

The cloud agent that generated the first RELEASE keystore **could not** write these secrets (GitHub App token lacks `secrets` permission). The owner must paste them from the private backup under `/opt/cursor/artifacts/signing/` (or their own copy).

## Local / CI build

Gradle looks for:

1. Env: `RELEASE_KEYSTORE_FILE`, `RELEASE_KEYSTORE_PASSWORD`, `RELEASE_KEY_ALIAS`, `RELEASE_KEY_PASSWORD`
2. Or `keystore.properties` (gitignored) with `storeFile` / `storePassword` / `keyAlias` / `keyPassword`

If neither is present, **release** builds fall back to the debug keystore (dev only).

## Never commit

- `*.jks`, `*.keystore`, `keystore.properties`, password files
