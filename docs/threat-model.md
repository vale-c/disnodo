# Threat model: sessions that keep running and delegation

This covers what [sessions that keep running](terminal-sessions.md#sessions-that-keep-running) and delegation add to what Disnodo already guards: a session runtime that outlives the app, the key that controls it, and the delegation tokens in each terminal. The rest of Disnodo's security model, such as renderer and preview isolation, is in [ARCHITECTURE.md](../ARCHITECTURE.md).

## What is at stake

- **Terminal input.** Anything that can type into a session runs code as the developer.
- **Terminal output.** Screens and scrollback can show secrets, such as tokens an agent prints.
- **The runtime key.** It authenticates the app to the runtime, and with it whoever holds it controls every kept session.
- **Delegation tokens.** A token lets its holder start agents in new workspaces of its project and type into the agents its session delegated.

## Who Disnodo defends against

| Who | What stops them | Checked by |
| --- | --- | --- |
| Another user on the machine | The runtime's folder is `0700` and its socket `0600`, and the delegation socket is `0600`. The key file is `0600` and keyring-encrypted. | `runtime.test.ts` |
| A same-user process that cannot read the user's files or keyring: a Flatpak or Snap app without home access, a container, a browser renderer | It cannot open the sockets or the key file, nor ask the Secret Service, which a sandbox filters out. | By the sandbox |
| A process that takes the socket's place, or relays between the app and the runtime | TLS with the pre-shared key: it completes no handshake, reads no output and injects nothing. | `runtime.test.ts`, impostor and relay tests |
| A key that leaked once | Each connection hands the app a new key inside TLS, and the old one is refused once the new one is stored. | `runtime.test.ts`, rotation test |
| A token of a session that ended | Revoked when its session ends or closes, and at startup unless its session still runs. The database keeps only its SHA-256. | `delegation.test.ts` |
| One cooperating agent reaching another session's delegated work | A token reaches only what its own session delegated. | `delegation.test.ts`, `e2e/delegation.spec.ts` |
| A key kept where no keyring encrypts it | Disnodo requires the keyring's mark on every ciphertext and refuses Chromium's built-in key. | `e2e/keyring.spec.ts` |

## Who it does not defend against, and why

A process running as the developer, outside any sandbox, can already do everything the developer can. Measured on Linux with GNOME Keyring and Yama `ptrace_scope` 1, on 2026-12-09:

- **It can read the runtime key.** An unlocked GNOME Keyring hands any same-user D-Bus client the `Disnodo Safe Storage` secret, because the Secret Service has no per-application access control. With that secret it decrypts the key file and controls the runtime. On macOS the keychain asks before another application reads the item. KWallet may ask, depending on its settings.
- **It can read every delegation token.** `/proc/<pid>/environ` of a same-user process is readable without ptrace rights, so any same-user process, including an agent in another terminal, can read another terminal's `DISNODO_SESSION`. Delegation scoping keeps cooperating agents apart; it does not contain a hostile one.
- **It cannot read the runtime's memory** while Yama `ptrace_scope` is 1 or more, which it is on most distributions. At 0, it can.

None of this is new access. Without the runtime, the same process can already edit the developer's shell startup files, the repositories that agents run code from, and Disnodo's own state and executable where they are writable, and with them run code in the developer's next terminal. The runtime does not widen what a same-user process can do. It moves the control point from the app's memory to a key in the keychain.

**Checking the connecting process.** Disnodo does not check which executable connects to the runtime. A same-user attacker can run Disnodo's own executable with a script of their choosing, so an executable check would not stop them, and Node exposes no peer credentials to check the user. The socket's permissions already check the user.

## Before persistence is on by default

The security work this needs is done: authentication, key storage and rotation, revocation, the keyring requirement, and cross-session scoping. On Linux, what remains is the accepted residual risk above, because the Secret Service cannot do better. These still stand in the way of default-on:

- Services started from a project's recipe end with the app. Until they keep running too, persistence covers terminals and agents, not the whole workspace.
- Packaged macOS builds have not yet been checked with persistence: crash, reconnect and update.
- Windows has no runtime.
