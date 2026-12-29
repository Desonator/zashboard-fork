# Zashboard Fork

[Русская версия](./README.md) · [Releases](https://github.com/Desonator/zashboard-fork/releases) · [Builds](https://github.com/Desonator/zashboard-fork/actions)

[![Build](https://github.com/Desonator/zashboard-fork/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/Desonator/zashboard-fork/actions/workflows/build.yml) · [Install](#install) · [ASClash mode](#asclash) · [Smart](#smart) · [Connections](#route) · [Tests](test/README.md)

Zashboard is a web dashboard for managing proxies and monitoring a network core through its API. This repository is a fork of [Zephyruso/Zashboard](https://github.com/Zephyruso/zashboard), with additional Smart-group features and its own release channel.

<p align="center">
  <img src="./readme/pc.png" height="300" alt="Zashboard on desktop">
  <img src="./readme/mobile.png" height="300" alt="Zashboard on mobile">
</p>

## Zashboard features

- Browse and select proxies, manage groups and providers.
- Test node and group latency, view measurement history, and filter by availability.
- Monitor connections, traffic, and runtime statistics; inspect logs and routing rules.
- Save multiple backend connections and customize themes, fonts, and CSS; install the dashboard as a PWA.
- Works with Mihomo and Clash API-compatible cores; the DAE API is also supported. Specific features depend on the connected core's API.

### Devices

Search **Devices** by source IP or local label. Open a card to chart transfer rates over the last minute of observation, filter connections by domain, IP, rule or node, and inspect a route.

Each card represents one address. A device can have multiple addresses. The dashboard sees only traffic handled by the core. Rates use active connections. Traffic totals and route counts also include the latest 500 closed connections across the dashboard. Totals can decrease as older entries leave the buffer.

<a id="route"></a>

### Checking a route

In **Connections**, find the domain and open a row or card. **Route inspector** shows the device, protocol, rule and chain reported for that connection. It uses the current node list to identify the provider and egress type. Insufficient evidence leaves the egress unknown.

Expand **Compare routes** to see up to five other active or recently closed connections with the same source IP and domain. Reopen the section to refresh the snapshot from the current session.

`DIRECT` means the core handled the connection and chose a direct route. Router traffic that bypasses the core never appears in its API. A missing entry alone cannot prove bypass.

<details>
<summary><strong>After a core restart</strong></summary>

Wait for the dashboard to reconnect and open a fresh connection. DNS mode is separate from the route. If prompted for authentication, check the selected backend’s secret.

<details>
<summary><strong>⚙️ Browser · HTTP and WebSocket</strong></summary>

The [Clash session](src/assembly/session.ts) stops streams on disconnect. After a network failure the retry delay doubles from 1 to 16 seconds. Once the probe succeeds, the client refreshes its snapshot and reopens streams. Authentication rejection follows a separate path.

</details>

</details>

## Features added by this fork

<a id="asclash"></a>

### Using ASClash

All Clash profiles support diagnostics, proxy selection and latency tests.
Use LuCI to manage configuration, rules, providers and updates.
Protection also covers existing profiles. Links with `managedBy=asclash` remain supported.

<details>
<summary><strong>Where to make changes in ASClash mode</strong></summary>

| Zashboard | LuCI → ASClash |
| --- | --- |
| Connections, latency tests, proxy selection | Configuration, providers, updates and restarts |

<details>
<summary><strong>⚙️ API request policy</strong></summary>

The [HTTP client](src/api/http.ts) checks method and path before sending a request. The [ASClash policy](src/api/asclash-policy.ts) permits reads and cancels requests such as `PATCH /configs` and `POST /restart`. Other clients using the same secret retain their permissions.

</details>

</details>

<a id="smart"></a>

### Smart groups

Open **Smart analytics** on the proxies page and select a group. Search and sort members by weight, connection count or traffic. Each bar shows the share of observed group connections. For nested groups the dashboard counts the immediate member reported in the chain. Unattributed connections stay in the denominator.

Expand a member to see up to ten weight changes and the last 60 probes for the group's test URL. Zero delay counts as a failed attempt. Median and P95 use successful probes only. The core reports eligibility separately. Opening analytics does not trigger any probes.

When the core reports groups with `type: smart` and exposes Smart weights, the dashboard can show:

- a single-line status row with the node count, weights, and latency; on narrow screens it scrolls horizontally, and on desktop it can be dragged with the mouse;
- weight and usage rank on node cards;
- a local history of Smart-weight changes in a tooltip;
- the three highest-weight nodes in a group's chain;
- sorting of Smart-group nodes by usage frequency.

<details>
<summary><strong>Reading Smart weights and history</strong></summary>

Each Smart-specific feature is shown only when Smart groups are present in API data. On official Mihomo without Smart groups, the related settings and indicators are hidden while ordinary proxy groups remain available. The final-outbound setting is generic and can be used without Smart. The three highest-weight nodes are Smart candidates, not a guaranteed route for an individual connection.

Weights refresh separately from proxy snapshots (at most once every 30 seconds on the visible page). Failed groups no longer present old rankings as current. History is stored locally per backend and records only changes.

<details>
<summary><strong>⚙️ Browser storage</strong></summary>

The [Smart module](src/assembly/proxies/smart.ts) stores changes in `localStorage` by backend ID. On load it retains up to 10,000 recent entries within 90 days. Clearing site data removes this history.

</details>

</details>

### Latency and nested groups

- Visible proxy group snapshots refresh every 10 seconds; provider details every 30 seconds (10 seconds on the provider tab). Full snapshots are requested on return and after manual tests.
- Mihomo/Prizrak measurements use exact test-URL history; missing data is unknown, not another group’s delay.
- Last probe and health eligibility are distinct: Prizrak sampling can keep a node alive after a failed probe. Manual tests respect expected-status and preserve fixed selections.
- Core API DNS queries can return real addresses even when the DNS listener returns Fake-IP. Client DNS, dnsmasq and WAN DNS (1053) must be checked separately in ASClash.
- Proxy cards have a medium size option in addition to small and large.

<details>
<summary><strong>Periodic checks in Prizrak-Core</strong></summary>

Dashboard refresh and core health checks run independently. If an inactive group has no new measurements, check `lazy`. For background checks on a compatible Prizrak-Core version, add these fields to the existing group.

```yaml
interval: 60
lazy: false
```

See the [Prizrak-Core proxy-group fields](https://core.prizrak.app/config/proxy-groups/) documentation for details.

</details>

### Fork updates

The dashboard checks releases from `Desonator/zashboard-fork`. To let the core download updates to this panel, set its `external-ui-url` to an archive from this fork:

```yaml
external-ui: ./ui
external-ui-url: https://github.com/Desonator/zashboard-fork/releases/latest/download/dist.zip
```

The dashboard's update check and the core's `external-ui-url` are separate settings: the first selects the repository used for update notifications, and the second tells the core where to download the panel files.

<a id="install"></a>

## Installation

1. Download `dist.zip` from the [Releases page](https://github.com/Desonator/zashboard-fork/releases).
2. Extract it and serve the `dist` directory as the external UI for your core or web server.
3. Connect to the core API. If the dashboard is served from the API's origin and no backend is saved yet, Zashboard tries to connect automatically. Otherwise, enter the API address and secret on the setup page.

`dist.zip` contains the ready-to-serve dashboard. GitHub's `Source code` archives contain source files and are not installable UI packages.

For limited storage, choose `dist-no-fonts.zip` without bundled text fonts when the release includes it.

### Build from source

Requirements: Node.js 22 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm build
```

The production site is written to `dist/`. To build and run a local container:

```sh
docker build -t zashboard-fork .
docker run --rm -p 8080:80 zashboard-fork
```

GitHub Actions builds the project on pushes to `main`. Pushing a version tag such as `vX.Y.Z` builds and publishes a GitHub Release with `dist.zip`.

## Browsers

- Chrome 111+
- Firefox 128+
- Safari 16.4+
- Jailbroken iOS 16.4 is not supported.

## Connect through URL parameters

Basic format:

```text
https://dashboard.example/#/setup?hostname=router.example&port=9090
```

> [!WARNING]
> Enter the secret in the setup form. A URL containing `secret` can remain in browser history or appear in screenshots.

<details>
<summary><strong>URL parameters and API discovery</strong></summary>

`protocol` · `hostname` · `port` · `secondaryPath` · `label` · `type=dae` · `managedBy=asclash`

If no backend has been saved and `hostname` is omitted, the dashboard probes the current page's origin. It also tries `http://127.0.0.1:9090` as a fallback. When authentication is rejected, the address remains in the form so you can enter the secret manually.

<details>
<summary><strong>⚙️ Link compatibility</strong></summary>

The [URL parser](src/helper/utils.ts) still reads `disableUpgradeCore` and `disableTunMode`. These fields do not guarantee hidden controls. The API server enforces permissions.

</details>

</details>

## Developer checks

See [`test/README.md`](./test/README.md) for load, browser, and regression scenarios. Common commands:

```sh
pnpm build
pnpm test:bench
pnpm test:verify
pnpm test:setup
node test/collapse.mjs
pnpm test:recovery
pnpm test:connection-route
```

## Upstream and license

This fork is based on [Zephyruso/Zashboard](https://github.com/Zephyruso/zashboard). The project is licensed under [MIT](./LICENSE). For fork-specific issues, use the [repository issue tracker](https://github.com/Desonator/zashboard-fork/issues).
