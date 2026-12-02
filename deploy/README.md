# Running the server on Proxmox, with deploy on push

Once this is set up, **merging or pushing to `main` deploys the server**. A GitHub Actions runner
inside the container picks up the push, runs the server tests, builds a release binary, backs up the
database, swaps the binary and restarts the service. If the new version doesn't answer
`/api/health` within 30 seconds, the previous binary and database come back automatically.

Everything in the container runs as **root**: the runner, the build and the server. There are no
extra users.

```
git push (main) ──► GitHub ──► runner in the LXC (polls GitHub, no open ports)
                                  cargo test → cargo build --release
                                  deploy/dnd-deploy.sh: back up DB → swap binary → restart → health check
```

Pushes that touch the server or the app deploy (`server/`, `src/`, `shared/`, `content/`, `deploy/`
and the like; the list is at the top of the workflow). The workflow builds the web client first and
bakes it into the server binary, so the browser version is always the same build as the server. Node
for that build is downloaded by the workflow itself; the container doesn't need it installed. To redeploy by hand, go to
**Actions → Deploy server → Run workflow** on GitHub. The deploy script and the systemd service file
are used straight from the repo, so changes to them also go live with the push.

| What | Where in the container |
|---|---|
| Binary (and `.prev`, the one before) | `/opt/dnd-server/` |
| Database | `/var/lib/dnd-server/dnd.sqlite` |
| Backups, one per deploy, newest 30 kept | `/var/lib/dnd-server/backups/` |
| Table password | `/etc/dnd-server.env` |
| Logs | `journalctl -u dnd-server -f` |

## One-time setup

### 1. Create the container (Proxmox web UI → Create CT)

- Template: **Debian 12** (download it under local → CT Templates → Templates if you don't have it).
- Unprivileged: yes. Cores: **2**. Memory: **2048 MB** (the release build uses link-time optimisation,
  which needs the RAM; the server itself uses a few MB). Disk: **16 GB** (Rust toolchain and build cache).
- Network: give it a fixed address (static IP or a DHCP reservation on your router), e.g. `192.168.1.50`.

Start it and open its console (or `pct enter <id>` on the Proxmox host). Everything below runs as root
in the container.

### 2. Packages and Rust

```bash
apt update && apt install -y build-essential curl git ca-certificates
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
```

`build-essential` is the C compiler for the SQLite that is built into the server; `curl` is for the
health check. Rust lands in `/root/.cargo`, which is where the workflow looks for it.

### 3. Table password (optional)

Leave this out for an open table.

```bash
echo "DND_PASSWORD=pick-something" > /etc/dnd-server.env
chmod 600 /etc/dnd-server.env
```

Changing it later: edit the file, then `systemctl restart dnd-server`.

**Read from screenshot (optional).** The library's "Read from screenshot" sends pictures to Claude and
needs an Anthropic API key (from console.anthropic.com). The easy way: log in as the admin, open
**Library → Read from screenshot** and paste it there. It's checked with Anthropic and kept in the
database (so the backups made on each deploy contain it). Or put it in this file instead; a key entered in the
app wins over this one. Only the admin and DMs can read screenshots, and each read is billed to the key.

```bash
echo "ANTHROPIC_API_KEY=sk-ant-..." >> /etc/dnd-server.env
systemctl restart dnd-server
```

### 4. The GitHub runner

On GitHub: **repo → Settings → Actions → Runners → New self-hosted runner → Linux, x64**. That page
shows download and `config.sh` commands with a one-time token. Run them in the container, with two
changes:

- The runner refuses to run as root unless told it's fine, so run this first:
  ```bash
  export RUNNER_ALLOW_RUNASROOT=1
  ```
- Add `--labels dnd-server --unattended` to the `./config.sh` command (or type the label
  `dnd-server` when it asks).

Then make it a service that starts with the container:

```bash
./svc.sh install root
./svc.sh start
```

The runner shows as **Idle** on that GitHub page when it's connected.

> If the repository is **public**: GitHub advises against self-hosted runners on public repos,
> because a pull request from a fork could run code on your machine, and here that code would be root
> in the container. This workflow only runs on pushes to `main` and by hand, never on pull requests,
> but also set **Settings → Actions → General → Fork pull request workflows** to require approval for
> all outside contributors. A private repo avoids the question.

### 5. First deploy

Push the deploy setup to `main` (or press **Run workflow**). Watch it under **Actions**; the first build
takes a few minutes, later ones are incremental. The first deploy creates the folders, installs and
enables the service, and starts it. Then, from your PC:

```powershell
curl.exe http://192.168.1.50:8787/api/health
```

should answer `ok`, and so should `curl.exe https://dnd.baumiweb.org/api/health` once the Cloudflare
Tunnel points there. The exe always connects to https://dnd.baumiweb.org, and the same address in a
browser opens the web version of the app.

### 6. Bring your existing characters (optional, before anyone logs in)

After the first deploy, stop the server in the container (`systemctl stop dnd-server`), then copy your
desktop database `%APPDATA%\dev.dndbaumiond.sheet\dnd.sqlite` over it (close the app first). From
Windows PowerShell:

```powershell
scp "$env:APPDATA\dev.dndbaumiond.sheet\dnd.sqlite" root@192.168.1.50:/var/lib/dnd-server/dnd.sqlite
```

then `systemctl start dnd-server` in the container. The first player to log in owns everything in it,
so log in first yourself. (`scp` as root needs SSH root login with a password or key; otherwise copy it
with `pct push <id> <file> /var/lib/dnd-server/dnd.sqlite` from the Proxmox host.)

## Friends outside your home network

Don't forward port 8787 on your router: it's plain HTTP. Either:

- **Cloudflare Tunnel** (what this table uses): `dnd.baumiweb.org` points at `http://<container-ip>:8787`
  (WebSockets work through it). The exe has that address built in; in a browser, players just open it. Set a long table password
  (`/etc/dnd-server.env`): player PINs are only 4–8 digits, so the table password is what keeps
  strangers out.
- **Tailscale:** install it in the container (unprivileged LXC needs `/dev/net/tun`; see Tailscale's
  "Proxmox LXC" guide), have friends join your tailnet, and use the container's Tailscale address.

## When something goes wrong

- **Deploy failed, rolled back:** the workflow log shows the last 40 log lines of the failed start.
  The failed binary is kept as `/opt/dnd-server/dnd-server.failed`, and the database files it touched as
  `backups/failed-<time>-dnd.sqlite*`.
- **Restore a backup by hand:** `systemctl stop dnd-server`, copy the backup over
  `/var/lib/dnd-server/dnd.sqlite`, then `systemctl start dnd-server`.
- **Roll back the code:** revert the commit on `main` and push; that deploys the older version. A
  database that a newer version already migrated may need its backup restored as well.
- **Build runs out of memory** (`signal: 9, SIGKILL` in the log): give the container more RAM or swap.
