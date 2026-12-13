# Install Beem-Net through MGU Store

1. In MGU Store, open **Settings → Sources**. Add `waliworld/Beem-Net` as a GitHub source and choose **Releases**.
2. Keep the built-in `robertnisipeanu/mgu-store` source enabled. It supplies the deploy tool, renderer, and internet uplink.
3. Select **Check now** in Settings, then open **Beem-Net** in the Store and choose **Install** or **Update**. Follow any restart prompt.

For a Store that accepts an HTTPS catalog source, use the Beem-Net catalog URL under Settings → Sources. Use one Beem-Net source so there is a single update channel. [Beem-Net catalog](https://github.com/waliworld/Beem-Net/releases/download/catalog/catalog.json)

The release includes the Beem-Net app, its backend, and the Chromium engine. The first install needs to download about 170 MB for Chromium. MGU Store verifies each package against the catalog. [Release and packages](https://github.com/waliworld/Beem-Net/releases/tag/catalog)

Beem-Net 1.2.13 requires MGU Render 0.6.33 or newer for full-width iDrive 7 touch routing. Follow the Store restart prompt to load the updated renderer.

If the Store blocks the install, open the Beem-Net detail page and check the error there. A missing dependency names the tool and the required version. If the Store reports that the app is already installed from another source, record that source name before making changes.

## Upstream installation history

The sections below document earlier upstream MGU Browser releases.

## Update to 0.16.0: desktop browser functions

Close Browser, refresh Releases and update **both Browser and Browser Runtime
to 0.16.0**. Engine stays **0.1.0**. Follow any Store reboot request. Existing
0.13.3 startup recovery and 0.14/0.15 audio, pacing and resource behavior remain.

The normal Chromium/Ozone browser uses its native UA/Client Hints and software
WebGL. HTTP/custom ports, native input and background networking, website
dialogs, frame-scoped permissions and phone file delivery extend the projected
browser. Certificate verification and the Chromium sandbox stay enabled;
`navigator.webdriver` stays true. These are compatibility changes, not a
CAPTCHA or protected-streaming guarantee.

Use the Browser file list to retrieve completed downloads through the paired
phone. Website upload controls open an origin-labelled chooser; select files
on the phone and explicitly confirm their use. Limits: 32 MiB per download,
64 MiB retained downloads, 16 MiB per upload, 32 MiB staged uploads, and bounded
counts. Retained files use the private persistent data directory outside the
384 MiB work mount. Download cancellation is monitored, so instantaneous disk
writes may exceed a threshold before cancellation. The phone endpoint uses
the existing authenticated local connection; no public file service is added.
That local transport remains HTTP. Downloaded files use private filesystem
permissions and are separate from the encrypted website-data archives.

Site data has a 64 MiB normal snapshot budget and a 192 MiB streamed encrypted
recovery budget, including complete database/WAL sets. Atomic replacement can
temporarily require both old and new archives. A visible storage failure above
those limits keeps the private unsaved work profile while available; it does
not make that copy durable through a backend restart or power loss. Website
data/reset actions also discard retained unsaved profiles. Encrypted URL tab
restore remembers up to eight GET addresses and the active tab, not forms,
POST bodies, navigation stacks or running JavaScript. See [TESTING.md](TESTING.md).

The unchanged Debian engine disables its Widevine component updater and ships
no authorized CDM. Netflix/Disney account playback and physical-headunit
qualification remain unconfirmed; ordinary browser mode does not change that.

## Update to 0.15.0: resources, occupied CarLifeMedia and native foreground

Close Browser, refresh Releases and update **both Browser and Browser Runtime
to 0.15.0**. Engine remains **0.1.0**. Browser can now reclaim the verified
287/CarLifeMedia source by disconnecting that source's existing connections
across sinks before creating its own connection to 1024. Other audio sources
and foreign SmartX lock files are not changed; release removes only the newly
owned connection. Displaced connections are not recreated automatically.

The frontend makes an actual SDK foreground request and waits for observed
visibility/focus before completing acquisition. Check the explicit tone,
ordinary video playback and pause/app-close behavior on the target headunit.
Both packaged UI locales are mandatory CI gates; simulated HMI/AudioManager
responses are not hardware qualification. See [AUDIO.md](AUDIO.md).

The native 0.14.0 pacing, video/controller improvements and all existing engine,
PCM and startup checks are retained. Follow any Store headunit-restart request.

The backend unit uses `MemoryLimit=infinity` and `TasksMax=infinity`,
`CPUShares=8192`, `Nice=-10`, and best-effort I/O priority 0. It sets no CPU quota,
CPU affinity or realtime scheduler class. These remove service-level caps and
increase scheduling priority; they reserve no physical memory or CPUs. The
private 384 MiB noexec/nosuid/nodev filesystem remains a separate storage quota.
Chromium also loses the former fixed four-renderer cap. Actual Chromium/Linux
UA and Client Hints are consistent, and cookie checkpoint changes include flags
and partition scope. Consent and authored Secure/HttpOnly/host-scoped cookies
survived an engine hard kill locally; this does not qualify physical power loss.

The exact-package driver now requires identity and cookie-hard-kill tests in
addition to video/audio, site fullscreen and controller tests. The packaged SDK
UI remains mandatory in English and German. Public Netflix/Disney pages loading
and a synthetic-email step do not verify the reported account error fixed or
protected playback. Netflix `/login` is email-first, with no guaranteed direct
password form; server CAPTCHA decisions cannot be disabled or auto-solved by
this update. See [TESTING.md](TESTING.md) for current evidence and limits.

Passive AX media reads fix the authored closed-shadow player's false audio
state. Unknown media status may retain an existing route for at most 4 seconds;
it never acquires a new route. Backend disconnection releases audio and clears
the frozen picture; readiness can reload the current URL/home only while the
app is visible and focused. The exact-package gate requires 11 audio/video stages
and five scripts, plus packaged SDK UI in both languages. A real Google search
still produced HTTP429/network-traffic CAPTCHA; no CAPTCHA interaction or
provider-error resolution is claimed.

## Update to 0.14.0: video and fullscreen

Close Browser, refresh the Releases source and update **both Browser and
Browser Runtime to 0.14.0**. Engine remains **0.1.0**; no replacement engine,
firmware ALSA library or CDM is distributed. The new audio helper fixes slow
PCM producer pacing. Fullscreen keeps site-player geometry, large pages retain
playing-media detection, and overloaded frame delivery avoids obsolete decodes.

After reopening, compare ordinary inline video, site/full-browser fullscreen,
resize/exit and audible playback separately. Local exact-engine/native-JPEG/PCM
tests are described in [TESTING.md](TESTING.md); they do not qualify every
provider or actual BMW speakers. Existing startup recovery, legacy migration,
controller input and phone-remote features remain included. Rotary requests
coalesce while preserving press ordering; the queue is bounded to 32 pending
jobs and 64 detents per merged rotary job, with excess/stale work cancelled.
Follow a Store
headunit-restart request after fresh recmgr registration.

## From a private 0.9.x installation or the `branch:main` channel

The runtime (`mgu-browser`) and engine (`mgu-browser-engine`) exist only as
release packages. With a `branch:main` source the Store therefore reports
`needs mgu-browser … which no source has`. Remove the source and add
`pllanaio/mgu-browser` again with **Releases**.

A runtime installed privately with mgu-deploy (0.9.x) has no Store origin.
The Store updates such a component from the only source that lists its id,
so the Releases source takes it over; no manual uninstall is needed. From
0.13.1 the runtime also deletes the unused 0.9.x engine folder
`/var/opt/mgu-browser/engine` once the versioned Store engine is installed.

## 0.13.3: native backend exits 125

The published 0.13.1 and 0.13.2 runtimes reproduce this failure even on a
clean installation: the launcher mounts 384 MiB, then its stale 128 MiB
post-drop check refuses the mount. No backend socket can be created. A shared
native constant now defines both the mount size and its maximum check. The
384 MiB quota and noexec/nosuid/nodev isolation are retained.

Refresh Releases and update **both Browser and Browser Runtime to 0.15.0**.
Engine stays **0.1.0**. Activation can recover stopped services only after
trusted current-boot recmgr evidence proves both Browser service names were
loaded. Fresh registration or unavailable evidence produces a Store reboot
request instead of a risky hot start. Follow that restart request, then reopen
the browser. No manual service command or firmware file edit is needed.

The root launcher publishes bounded startup diagnostics through a protected
status file. An explicit child readiness signal replaces the elapsed-time guess.

## Historical 0.13.2: folders from a private 0.9.x installation

"Browser-Dienst noch nicht bereit" without end: the runtime setup refused
folders the private 0.9.x installation had created under another owner
(`/var/opt/mgu-browser/data`, `work`, `network`), and the backend unit had
`Restart=no`, so it stayed down. From 0.13.2 such folders are moved aside
(`<name>.legacy-<time>`, never deleted), setup problems are retried, the unit
restarts always, and `/run/mgu-browser/status.json` reports each step; the
app shows that reason instead of the generic message.

## Update to 0.13.0

Refresh the Releases source and update **Browser** (the Store installs Browser
Runtime 0.13.0 first). The engine stays 0.1.0. New: about 30 fps with
changed-region updates, cookies and consent survive ignition-off without a
master password, ad/tracker blocking, frozen background tabs and the phone
remote control ([REMOTE.md](REMOTE.md)). Frontend and runtime negotiate the
frame format, so an update in either order never shows a black page.
The runtime opens TCP 39123 on the WLAN interfaces for the phone remote.

## Update to 0.12.0

Close Browser, refresh the Releases source and update both Browser and Browser
Runtime to **0.12.0**. Chromium Engine remains **0.1.0**. The runtime builds a
new static privilege launcher and native audio bridge from the published MIT
sources; unchanged helpers/codec still come from the hash-verified 0.10.0 base.
Native source hashes, compiler flags and GLIBC ABI imports are recorded in
`runtime-provenance.json`. No firmware audio library or CDM is redistributed.

The frontend's AudioManager interfaces are optional so a unit lacking them
can still install the browser. Audio activation requires the verified
CarLifeMedia source, the existing `mgu_alsa` group and stock SmartX plugin.
Since 0.15.0, occupied connections of source 287 can be displaced as described
above; connections of other sources and foreign locks remain untouched. Test the
explicit tone, video/pause, tab switch and app close on the target headunit.
Details and hardware limits: [audio](AUDIO.md). Protected playback additionally
requires a separately authorized module; see [DRM](DRM.md).

## Update to 0.11.0

Refresh the Releases source, close Browser, and update **both Browser and
Browser Runtime to 0.11.0**. The Chromium Engine stays at immutable **0.1.0**;
its original artifact and corresponding sources remain in release v0.10.0.
The frontend uses new runtime commands, so a frontend-only branch build against
runtime 0.10.0 is insufficient. Reopen Browser after both updates.

Live checks: rotate/press on a link, checkbox and text field; open a link in a
new tab; play an unprotected video; enter/exit fullscreen; then use Settings →
Media & streaming → Test tone (1 s). Record audible/not audible separately from
successful tone generation. BMW speaker integration remains open. See [audio](AUDIO.md).

## Installation and updates

Keep the vehicle parked, stably powered and in diagnostic mode for deployment.
Allow at least **2 GiB free persistent storage** for extraction and retaining a
previous engine version. The first install may require a restart requested by
the Store for service registration. In Browser → Settings → Wi-Fi, connect the
hotspot through the shared Internet uplink. The browser does not create a
competing DHCP/routing/firewall stack.

No SDK is in the frontend archive: Deploy generates it from a stock BMW donor
already on the owner's head unit. No Chrome, Widevine CDM, credentials, browser
profiles, cookies, SSH keys or BMW firmware are distributed.

The runtime uses UID **3911** and refuses a conflicting named system account.
It discovers the frontend's actual UID from trusted manager registration,
rather than assuming 12443. An unrelated app already named `mgu_browser` must
be resolved before using this binary release; binary releases cannot be renamed
by the Store. Arbitrary private development installations need migration review;
the release does not promise to adopt legacy files or service scripts.

## Isolation and rollback

Engines live under `/var/opt/mgu-browser-engine/versions/<version>/engine`.
Their interpreter and library paths point to that immutable version. BMW system
libraries are not replaced. Setup validates the engine and root-owned setuid
sandbox; Chromium and the backend run unprivileged with sandbox/TLS checks
enabled. Temporary profiles use a private 384 MiB noexec/nosuid tmpfs (128 MiB up to 0.12).

Close Browser before updating. Updates/rollback use the official deployer's
version directories and `current` links. Roll back the affected component in
Store/deploy if an update fails; runtime rollback does not automatically roll
back a separately updated frontend or engine. The initial release has no earlier
public version to restore. Engine activation restarts an active backend;
rollback also resumes one stopped by engine deactivation. Removal stops only
the browser's backend and retains user data; privacy settings provide deletion.
Do not delete an engine used by a running browser or interrupt deployment power.

## Verification and limits

The packages were installed with **mgu-deploy 0.7.17** in an isolated Linux
fixture with a synthetic donor. The real packaged backend and sandboxed Chromium
started with dynamically allocated app UID **13001**, rendered a frame and
created a tab. Runtime update/rollback were exercised. Systemd, app manager and
vehicle services in this fixture are simulated; whole-car boot, recovery-manager,
power loss and every firmware version are not qualified by that test.

Earlier private frontend 0.9.1/runtime 0.9.2 displayed websites and accepted
iDrive on the author's ID7. The installation-fixture results above describe
the historical 0.10.0 integration. The current release implements the separate
AudioManager/SmartX route, while actual vehicle speakers and provider playback
remain unqualified here. No CDM is included. See [testing](TESTING.md).

The historical 0.11.0 update reuses the exact hash-verified native helpers, N-API modules
and JPEG library from 0.10.0. Their C sources must match the pinned original
hashes before the builder accepts this path. JavaScript, frontend and metadata
are rebuilt; the engine is not repackaged from a newer build host. The new
release includes `runtime-provenance.json` identifying these inputs.

## Source channel and licenses

Beem-Net distributes its installable packages through the **Releases** channel. The public MIT app kit builds the frontend and MGU Store supplies the OAP SDK from its local donor package.

Original code is MIT licensed; dependencies keep their licenses. The versioned
release supplies `corresponding-source-0.10.0.tar` containing matching Debian
source archives/patches and a source index with sizes/hashes. This is a license
asset, not a vehicle install package. See [build instructions](../release/README.md)
and [third-party notices](../THIRD_PARTY_NOTICES.md).

References: [Store publishing contract](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md),
[idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps).
