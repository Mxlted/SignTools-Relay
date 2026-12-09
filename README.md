# SignTools-Relay

Give SignTools one stable builder URL. SignTools-Relay pairs with your self-hosted workers, checks their availability, and routes each signing trigger to a single builder. The routing desk shows builder health, queue depth, and recent dispatches as they change. The console opens in dark mode. Use the theme control to switch to ivory and save that preference in your browser.

![SignTools-Relay in dark mode with two online builders, one active test job and four dispatches](docs/dashboard.png)

[View the ivory theme](docs/dashboard-light.png)

## Start with Docker Compose

**Upgrading an existing installation?** Keep its Compose project name so Docker reuses its service and data volume. For an installation started with the former defaults, add `COMPOSE_PROJECT_NAME=makerelay` to your existing `.env` before rebuilding. If you previously set a custom project name, keep that value. New installations use `signtools-relay`.

Run these commands from this directory on a host that can reach your builder Macs. For LAN-wide discovery on a Linux host or NAS, start the relay with the [LAN discovery override](#lan-discovery).

```sh
docker compose up -d --build
docker compose exec relay /signtools-relay admin-key
```

Open the relay console on port **8091** and unlock it with the console key from the second command. From another machine, use the Docker host’s LAN address. The relay generates its console key and its separate SignTools service key on first start. [Open the local console](http://localhost:8091)

1. Start SignTools Builder on a Mac, select its LAN address, and choose **Copy Service Config**. [SignTools Builder](https://github.com/Mxlted/SignTools-Builder)
2. In the routing desk, choose **Pair builder**, paste the block, and select **Review connection**. Check the address and give the Mac a recognizable name, then choose **Verify & pair**. The relay checks the worker’s authenticated status before saving. You can also enter the details manually. For an unreachable worker, **Save offline** lets you enroll it for later.
3. Open **Connection**. Enter the relay address reachable from the SignTools service, then click **Copy configuration**. Merge the block into `signer-cfg.yml` and restart SignTools. A SignTools container on a different Compose network can use the relay host’s LAN IP and published port. The signal path shows the last authenticated request since the relay started and whether signing settings have arrived.
4. Submit a job through SignTools. The selected worker downloads and returns the job directly to the SignTools `server_url`. Every paired Mac needs to be able to reach that URL. [SignTools configuration guide](https://github.com/SignTools/SignTools/blob/master/INSTALL.md#21-configuration-file)

For example, if the relay host is `192.168.1.10`, the service configuration looks like this. **Copy configuration** fills in the actual relay key.

```yaml
builder:
  selfhosted:
    enable: true
    url: 'http://192.168.1.10:8091'
    key: '<relay service key>'
```

## LAN discovery

On the builder Mac, open the relay’s LAN address and choose **Discover builders**. The relay listens for `_signtools._tcp.local.` on IPv4 and IPv6 for eight seconds. It also sends a direct Bonjour query to the console connection’s private IP on UDP port 5353. This lets a bridged relay find the Mac running the console when multicast cannot reach the container. The relay must see the Mac’s LAN IP as its connection peer and the Mac must accept the query. A reverse proxy can hide the Mac’s address.

Results appear as they arrive. Select **Pair**, choose the advertised address or hostname, and enter the worker’s key. A hostname can follow a changing IP when the relay’s resolver supports it. Discovery itself sends no credentials.

For routed networks with local DNS, publish an SRV record for `_signtools._tcp` in your DNS domain and point it at each builder’s hostname and listening port. Set `RELAY_DISCOVERY_DOMAIN` to that domain. The relay queries those records alongside Bonjour. Pasting a builder configuration also works across networks that allow direct HTTP connections.

To discover **other Macs** from any device on the LAN, multicast must reach the relay. Docker bridges and Docker Desktop often cannot receive advertisements from the physical LAN. On native Linux, including a Linux NAS, use the host-network override to listen on the host’s interfaces. Run this in the existing Compose project to keep its data volume. [Docker host networking](https://docs.docker.com/engine/network/drivers/host/)

```sh
docker compose -f compose.yaml -f compose.lan.yaml up -d --build
```

Use a recent Docker Compose v2 or newer with support for the `!reset` merge tag for the Linux override. [Compose merge reference](https://docs.docker.com/reference/compose-file/merge/#reset-value)

## Routing and availability

- The relay reads each paired builder’s authenticated `GET /status` every ten seconds when idle, immediately after dispatch, and every two seconds while work is present. It also checks availability before each trigger, prefers the smallest active-plus-pending count, and breaks ties in favor of the least recently used worker.
- The console receives updated snapshots on a same-origin event stream. On interruption it shows the last readings, retries the connection, and can refresh by HTTP while streaming is unavailable. [Server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- SignTools posts form-encoded settings to `POST /secrets`. The relay stores the latest settings even when all workers are offline and replays them to the selected worker immediately before `POST /trigger`. A newly started builder can take the next job.
- If a candidate cannot be reached or accept settings, the relay tries the next available builder. With no usable worker it returns HTTP 503. If a trigger may already have been accepted, it returns HTTP 502 and records the worker in **Activity**. Check that worker before resubmitting. A signing process already running on a Mac cannot migrate if that Mac shuts down.
- The builder protocol has one status stream per endpoint. After a successful dispatch, the relay’s `GET /status` follows the latest routed builder’s live log. If that worker disappears, the relay reports it unavailable. SignTools owns the job queue and signed artifacts.
- Pair each pool with one SignTools installation. The builder protocol carries a single current settings payload and has no per-trigger job identifier. [SignTools self-hosted client](https://github.com/SignTools/SignTools/blob/master/src/builders/selfhosted.go)

## Configuration and storage

| Setting | Default | Purpose |
| --- | --- | --- |
| `RELAY_PORT` | `8091` | Compose listener and published port. |
| `RELAY_PUBLIC_URL` | Browser origin | Initial endpoint in the console’s service configuration. Set this to the relay’s LAN URL when managing through localhost or a tunnel. The console remembers the last endpoint copied in each browser. |
| `RELAY_DISCOVERY_DOMAIN` | Empty | Optional DNS domain containing the builders’ `_signtools._tcp` SRV records. |
| `RELAY_DATA_DIR` | `/data` in Docker, `./data` when running directly | Location of the private state file. |
| `RELAY_ADDR` | `:8091` | Native listener, set automatically by Compose. |

Put Compose settings in a local `.env` file or export them before starting the service. The `relay-data` volume keeps pairings, keys, the latest signing settings, the routed-job count, and the most recent 80 events across restarts. The state file is written atomically with mode `0600`. Use one relay instance per volume. Treat the volume and its backups as credentials.

HTTP carries authentication and signing settings in clear text. Use a trusted LAN, VPN, or HTTPS for the relay and builder connections. The container runs as a non-root user with a read-only root filesystem. Web assets are bundled and load locally.

## Development

Go 1.26 or newer builds the relay and embedded web UI. The builder source checkout is a reference and is excluded from the repository and Docker build context.

```sh
go test -race ./...
go run .
```

In another terminal, run `go run . admin-key` to unlock the console. `GET /healthz` checks the relay process independently of worker availability.
