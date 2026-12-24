# Self-Hosted Standalone Node (`onicord-node`)

`onicord-node` lets you run Onicord's **Modo Nodo** 24/7 on a spare PC, VPS, NAS, or Raspberry Pi (`linux/amd64` and `linux/arm64`) without Electron or Chromium. It keeps your rooms connected to the Hyperswarm DHT, stores encrypted chat history and metadata in SQLite WAL, and caches CAS media files so other peers can sync anytime.

## Quick Start (Docker Compose)

1. Save the [`docker-compose.yml`](../../docker-compose.yml) file in a folder on your server.
2. Start the node:

```bash
docker compose up -d
```

3. Read the first-time Admin Token from the logs:

```bash
docker compose logs onicord-node
```

4. In **Onicord Desktop → Settings → Standalone Node**, enter your node URL (e.g. `http://127.0.0.1:47820` or your LAN/VPN address) and paste the Admin Token to send any server to your node with one click.

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ONICORD_DATA_DIR` | `/data` | Persistent storage path for SQLite DBs, CAS, and `node-admin.json`. |
| `ONICORD_NODE_NAME` | `Onicord-Node` | Nickname used when creating the node profile for the first time. |
| `ONICORD_ADMIN_HOST` | `127.0.0.1` | Bind host for the admin HTTP API (use `0.0.0.0` inside Docker). |
| `ONICORD_ADMIN_PORT` | `47820` | Port for the admin HTTP API. |
| `ONICORD_ADMIN_TOKEN` | *(auto-generated)* | Optional fixed Bearer token (otherwise generated into `node-admin.json`). |
| `ONICORD_ADMIN_UI` | `false` | Set to `true` to enable the lightweight token-protected web admin page. |
| `ONICORD_CAS_MAX_BYTES` | `2147483648` | Max CAS cache size in bytes (2 GiB default). |
| `ONICORD_ROOMS` | *(empty)* | Optional comma-separated rooms to register on boot (`CODE` or `CODE#SECRET`). |

## Security Notes

- Always keep the admin port bound to `127.0.0.1`, a private LAN, or a VPN (Tailscale/WireGuard) unless placed behind HTTPS reverse-proxy auth.
- `GET /api/rooms` never returns `roomSecret`.
- `onicord-node` is an archive/sync P2P node; it does not act as a TURN/SFU media relay.
