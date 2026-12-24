# Ironwake

A browser-based 3D real-time strategy game. Win by destroying the enemy Commander on one of six battlefields. Choose between two factions. Both teams start with equal resources in mirrored positions. The maps, models, balance and sound effects were made for this game.

![Ironwake starting base on Talus Pass](docs/battlefield.png)

## Start a game

Use Node.js 22.12+ or 24 and a browser with WebGL 2 enabled.

```sh
npm ci
npm run build
npm start
```

Open [the local game](http://localhost:5173). For development, `npm run dev` runs the game server and Vite together. Stop one before starting the other on the same port. Both honor `HOST` and `PORT`, or `--host` and `--port` after `--`.

## Play with a friend

Open **Multiplayer → Create private room**. Both players must use the same server. Have the other player open its URL, enter the six-character room code and choose **Join**. Away from localhost you can also copy an invite link. The host's battlefield is used for the room. **Quick match** pairs the next two players waiting for the same battlefield on that server. The battle starts immediately when both seats are filled.

- To try both seats on one machine, use two browser windows.
- For LAN play, start the production server and use its LAN address on port 5173 from both devices.
- For internet play, run one instance of the production server on a host reachable by both players. A private code alone cannot connect to another machine's localhost. Forward HTTP and WebSocket upgrades on `/ws` to the same process. Terminate TLS at the hosting service or reverse proxy for HTTPS and WSS. The health check is `GET /healthz`. Serving only the static files in `dist/` leaves multiplayer unavailable.
- The included Dockerfile builds the browser client and runs Node as an unprivileged user. The container listens on port 5173 by default.

```sh
docker build -t ironwake .
docker run --rm -p 5173:5173 ironwake
```

The authoritative simulation advances at 20 ticks per second and sends each player a filtered view at 10 updates per second. Both sides pause during a connection interruption. Reconnection is automatic within 30 seconds, including after refreshing the same tab if session storage is enabled. Surrender or a disconnect timeout awards victory to the opponent. Rooms and games are held in memory, so restarting the server ends matches.

## Deploy with a Render Blueprint

The [Blueprint](render.yaml) runs one Node 24 web service in Frankfurt. The game and WebSocket server share the port Render provides. All assets are built from the lockfile. No database, API keys or separate static site are required.

For the first deployment, open [Render](https://dashboard.render.com/) and choose **New → Blueprint**. Connect the private `josh-renton/ironwake` repository, select `main`, and use the root `render.yaml`. Review the single free web service before deploying. Render needs read access to this repository.

Use the HTTPS service URL to play and share invite links. To test a deployment from a checkout with dependencies installed, pass the service URL to the included check.

```sh
node scripts/check-deployment.mjs https://YOUR-SERVICE.onrender.com
```

The check loads the browser assets, joins two temporary players to a fresh private room, verifies that their clocks advance and checks that they agree on the result. It leaves existing matches alone.

[Free services](https://render.com/docs/free) sleep after 15 minutes of inactivity, so the first visit can take about a minute. [GitHub Actions](.github/workflows/ci.yml) tests every push to `main`, starts a deploy and plays a match on the live service. It needs the service's deploy hook in the `RENDER_DEPLOY_HOOK_URL` repository secret. Deploys and restarts end live matches. Keep the service at one instance until match state is shared across servers.

## Command your forces

Choose **AI** in the top-left corner or **Game menu → AI difficulty** to change the opponent during a solo skirmish. You can also choose a difficulty when starting a new battle. The browser remembers your selection.

| Difficulty | Enemy behavior |
| --- | --- |
| Practice | The enemy stays idle and holds fire, even if attacked. Build, research and test your troops at your own pace. |
| Easy (default) | The first two-unit raid leaves after three minutes. Later raids arrive roughly 90 seconds apart and grow to five units. |
| Normal | The original opponent sends four units after about a minute and attacks every 42 seconds when troops are available. |
| Hard | The first raid leaves after about 30 seconds. The enemy sends larger groups roughly every 26 seconds. |

The solo skirmish waits for your first order. Select the Commander and build an extractor on the nearby silver deposit. Select the factory to queue Bastion tanks, then add Longbow artillery and a spotter. Use a turret to defend the river approach while the army assembles.

| Action | Control |
| --- | --- |
| Select a unit or group | Click or drag a box. Double-click for visible units of the same type |
| Add or remove units from a selection | Shift + click |
| Move, attack a visible enemy, repair an ally or reclaim a wreck | Right-click |
| Attack while advancing | A, then click terrain or the minimap |
| Toggle self-defense for selected armed units | Z or **Defend** in Orders |
| Build a structure or train a unit | Select a builder or factory and use Q, W, E, R or T |
| Switch build or production tab | V |
| Open research / resource flow | U / I |
| Switch converters on or off | O |
| Queue another order | Hold Shift while issuing it |
| Set a rally point | Select the factory and right-click |
| Remove a unit from the production queue | Click its queued portrait |
| Move, patrol, stop, repair, reclaim | M, P, S, D, C |
| Find Commander / select mobile combat units | F / B |
| Save and recall groups | Ctrl or Command + 1–9, then 1–9 |
| Pan and zoom | Arrow keys, middle drag or minimap. Scroll or use + and − |
| Expand minimap / show help | Tab / H |
| Cancel targeting or open menu / pause solo | Esc / Space |

Armed units start with **Defend** on. They fire automatically and prioritize visible attackers they can hit. Idle troops can move up to 24 units from their post to return fire, then come back when the threat passes. Movement and work orders take priority. With **Defend** off, units hold fire until given an Attack or Attack Move order. Selecting a group with mixed settings and pressing **Defend** enables it for all selected armed units.

On touchscreens, tap an ally and then tap terrain or an enemy. Drag to pan, pinch to zoom, and use the order buttons for specific actions.

Metal and energy flow continuously. The top bar shows reserves, storage caps and net rates. Empty reserves slow work proportionally. Builders can resume or assist construction with Repair. The population cap includes structures. Radar shows distant contacts on the minimap. Cliffs block direct ground fire. Gunships can cross water, and artillery fires over cliffs with a spotter. The diamond on the map marks the other team's starting position.

## Factions

| Faction | Strengths | Own designs |
| --- | --- | --- |
| Halden Combine | Plating absorbs 15% of all damage. Wrecks yield 50% more metal | Bastion tank, Atlas walker, Colossus siege tank |
| Vesper Array | Mobile units carry shields that recharge after six seconds without damage | Skiff and Arc hovercraft, which cross rivers, and the Prism beam platform |

Everything else in the arsenal is shared. Solo skirmishes pit you against the other faction. Online, each player picks their own.

## Technology, power and veterans

Build a Research Lab from the **Industry** tab, then open research with U. Mechanization unlocks the Atlas or Arc, Lancer railgun and Converter. Fusion unlocks the Tempest bomber, Colossus or Prism, and Fusion reactor. Extra labs speed up research, up to three. Progress stops while a team has no lab.

Wind turbines are cheap, but their output rises and falls with the weather and differs by battlefield. Depots raise storage limits. Converters turn surplus energy into metal and stand by when power is needed elsewhere. Extractors on gold deposits yield more metal.

Each side can field 500 units in a solo skirmish and 300 online.

Combat units earn experience from damage and kills. Each of the three ranks above Recruit adds damage and shortens reloads.

| Battlefield | Size | Wind | Character |
| --- | --- | --- | --- |
| Talus Pass | 220 × 160 | 100% | Three bridges across a pine valley |
| Frostfall | 308 × 224 | 125% | A rich island between two fjord channels |
| Ember Rift | 396 × 288 | 80% | A dry central pass with four outer bridges |
| Greyfen Reach | 616 × 448 | 105% | Wooded lowlands and five bridges |
| Sable Expanse | 880 × 640 | 90% | A dusk desert with a broad dry pass |
| Hollow Crown | 1188 × 864 | 135% | A huge frozen island with the richest metal |

The three largest maps are laid out by `node scripts/make-maps.mjs` from outlines in `shared/map.js`. Expect long matches there, with several expansions. The AI trains engineers to claim distant deposits.

## Verify changes

```sh
npm test
npm run test:browser
```

The first suite covers simulation and loopback WebSocket behavior. The second builds the production client and uses isolated Chrome sessions to play solo, change battlefields, research, check a phone layout, and host, join, surrender and rematch online. It uses installed Chrome by default. Set `CHROME_PATH` for a different Chromium executable and `PREVIEW_DIR` to save screenshots. The Docker recipe is separate from these tests.

Use **Run workflow** in the GitHub Actions tab to run the browser checks. A production deployment requires a push to `main` that passes the test job.

## Design references

The [gameplay overview](https://en.wikipedia.org/wiki/Total_Annihilation#Gameplay) and [Core Prime mechanics guide](https://guide.coreprime.net/en/ta/mechanics/) informed the choice of RTS concepts, including continuous resource flow, salvage and sensor coverage. Ironwake has its own rules and assets.
