# MakeRelay

Give SignTools one stable builder URL. MakeRelay pairs with your self-hosted workers, checks which ones are available, and routes each signing trigger to a single builder. The web console shows builder health, pending and active jobs, and recent dispatches.

![MakeRelay overview with two paired test workers](docs/dashboard.png)

## Start with Docker Compose

Run these commands from this directory on a host that can reach your builder Macs.

```sh
docker compose up -d --build
docker compose exec relay /makerelay admin-key
```

Open the relay console on port **8091** and unlock it with the console key from the second command. On the Docker host, open [localhost:8091](http://localhost:8091). If you are on another machine, use the Docker host’s LAN address. MakeRelay generates its console key and its separate SignTools service key on first start.

1. Start [SignTools Builder](https://github.com/Mxlted/SignTools-Builder) on a Mac. Select a LAN address in the builder app and use **Copy Service Config** to get that worker’s URL and key.
2. In MakeRelay, choose **Add builder** and enter a name, the worker URL, and its key. Repeat for each Mac. Use **Scan network** to discover advertised builders on networks that carry Bonjour multicast. Pair each result with its own key.
3. Open **Connection** in MakeRelay. Enter the relay address reachable from the SignTools service, then click **Copy configuration**. Merge the block into `signer-cfg.yml` and restart SignTools. A SignTools container on a different Compose network can use the relay host’s LAN IP and published port.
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

The scan browses `_signtools._tcp.local.` for four seconds. An advertised worker appears as a pairing candidate. MakeRelay sends credentials only to the addresses you pair.

The default Compose network supports manual pairing with reachable LAN addresses. Docker bridges and Docker Desktop often cannot receive multicast advertisements from the physical LAN. On native Linux, use the host-network override to enable discovery on the host’s interfaces. On Docker Desktop, manual pairing by LAN IP also works when the worker listens on its LAN address. [Docker host networking](https://docs.docker.com/engine/network/drivers/host/)

```sh
docker compose -f compose.yaml -f compose.lan.yaml up -d --build
```

Use a recent Docker Compose v2 or newer with support for the `!reset` merge tag for the Linux override. [Compose merge reference](https://docs.docker.com/reference/compose-file/merge/#reset-value)

## Routing and availability

- Every ten seconds the relay reads the queue counts from each paired builder’s authenticated `GET /status`. It checks again on each trigger, prefers the smallest active-plus-pending count, and breaks ties in favor of the least recently used worker.
- SignTools posts form-encoded settings to `POST /secrets`. MakeRelay stores the latest settings even when all workers are offline and replays them to the selected worker immediately before `POST /trigger`. A newly started builder can take the next job.
- If a candidate cannot be reached or accept settings, the relay tries the next available builder. With no usable worker it returns HTTP 503. If a trigger may already have been accepted, it returns HTTP 502 and records the worker in **Activity**. Check that worker before resubmitting. A signing process already running on a Mac cannot migrate if that Mac shuts down.
- The builder protocol has one status stream per endpoint. After a successful dispatch, the relay’s `GET /status` follows the latest routed builder’s live log. If that worker disappears, the relay reports it unavailable. SignTools owns the job queue and signed artifacts.
- Pair each pool with one SignTools installation. The builder protocol carries a single current settings payload and has no per-trigger job identifier. [SignTools self-hosted client](https://github.com/SignTools/SignTools/blob/master/src/builders/selfhosted.go)

## Configuration and storage

| Setting | Default | Purpose |
| --- | --- | --- |
| `RELAY_PORT` | `8091` | Compose listener and published port. |
| `RELAY_PUBLIC_URL` | Browser origin | Default endpoint in the console’s service configuration. Set this to the relay’s LAN URL when managing through localhost or a tunnel. |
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
