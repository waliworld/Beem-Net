<p align="center"><img src="docs/media/logo.png" width="120" alt="Beem-Net"></p>

# Beem-Net

An internet browser for **BMW iDrive 7 and iDrive 8**, installed from the
[MGU Store](https://github.com/robertnisipeanu/mgu-store). A real Chromium runs on the head unit, out of sight; the
app supports touch, the iDrive controller and a phone remote.

> **Beta 4, experimental.** Unofficial and unaffiliated with BMW or Google.

**[Install from MGU Store](#install)** · Add `waliworld/Beem-Net` and select **Releases** for a complete install.

**1.6.13 · Steadier Maps handoff, lighter on the head unit** · Update **Beem-Net** and **Beem-Net service** together.
**Play on cluster** retries up to three times when MGU Maps is busy or its connection
breaks, and video keeps moving across more buffered gaps
([details](docs/cluster-media-handoff.md)).

The browser now runs at normal CPU and disk priority. The audio helper sleeps
when the output is closed and no sound is arriving. Beem-Net checks internet
access when you ask and monitors download sizes only during transfers.
Minimizing a page without active audio also suspends media inspection, unless
the page is feeding the cluster. Sites can still run scripts in a minimized tab.

**1.6.11 · Minimize and Exit** · The two buttons are at the right end of the browser toolbar.

- **− Minimize** hides the page, disconnects the phone remote and stops center-screen
  updates. The tab, existing audio and downloads can keep running and use resources.
  An active [parked cluster video](docs/cluster-media-handoff.md#background-playback)
  can continue. Reopen Beem-Net to return to the page.
- **× Exit** stops playback on both displays, releases audio, interrupts active
  downloads and closes Chromium. The service shuts down after saving the session.
  Use this option to stop background activity.

**1.6.10** · Playback can recover from short gaps between buffered video segments.
Repeated frame-rate messages and brief decoder stalls no longer interrupt a
healthy cluster feed. A covered center display does less work, and idle
sessions skip unnecessary checks. See the [playback test guide](docs/cluster-media-handoff.md#playback-interruptions).

**1.2.33** restored 1.2.31 after a reported startup crash in 1.2.32.

**1.2.31** · [Preview a desktop tab](docs/tab-preview.md) on the
cluster while parked. The [optional computer helper](https://github.com/waliworld/Beem-Net/releases/download/catalog/beem-tab-preview.zip)
can share a browser tab such as an Android emulator. Android runs on the
computer. Waze and vehicle GPS in the emulator remain unverified.

**1.2.30** · [Maps & traffic](docs/navigation.md) opens regional web maps
and hands routes to Waze or Google Maps on a phone. Waze provides its own
police alerts where available. There is no separate police feed for the cluster.
**Media & Streaming** shows the renderer's latest timings on supported units.
Covered pages and identical fullscreen pictures need less processing.

**1.2.29** · Choose **50%**, **75%** or **Fit** next to **Play on cluster**.
The size is saved and adjusts live inside the MGU Maps window. On supported
renderers, **Zoom** crops the picture inside that area. Beem-Net now checks for
a new picture during each frame transfer to reduce delays on busy head units.

**1.2.28** · Eligible fullscreen videos switch automatically to the
head unit’s shared-memory video layer. Audio, subtitles, site controls and phone
input stay with the website. Netflix and encrypted videos keep their regular
browser display. Unsupported renderers fall back automatically.

Resting the controller on a YouTube link for a second can prefetch its watch page
when playback is idle and data saver is off. This can contact YouTube before you
press Play. A direct HTTPS MP4 can retry a network failure once from the last
observed position. Adaptive streams keep the site’s buffer and recovery logic.

**1.2.27** · Beem-Net starts Chromium with one fewer hidden page and skips
rebuilding unchanged Home, Library and Settings screens. Small animations send only
the changed area. Video with side bars can reuse the same memory for successive
frames. Playback quality, Widevine, downloads and the phone and cluster controls
are unchanged.

**1.2.26** · A slow response from the previous page no longer holds up taps,
scrolling or controller input on a new page. Beem-Net reuses unchanged toolbar graphics
and pauses center display updates when a menu covers the page or the renderer falls behind.
Cluster playback and phone control keep their own connections.

**1.2.25** · Once the video appears on the cluster, you can leave fullscreen,
go Home, switch tabs, or minimize Beem-Net while parked. Reopen Beem-Net and tap
**Back to maps** to end cluster playback. Closing the original video tab also ends the feed.

**1.2.24** · Tap **Play on cluster** beside the tabs on a YouTube watch page
after selecting **Beem-Net Video** in MGU Maps. Tap **Back to maps** to switch back.
If the player reports an error or stalls, **Retry video** requests the last known
YouTube position. Other sites offer **Reload page**. Neither action runs automatically.

**1.2.23** · Fixed a fullscreen issue where YouTube's controls filled the display
while the picture stayed small and off-center. Both the player button and Beem-Net's
fullscreen action now fit the picture to the available space as the browser bars hide.
Videos keep their original proportions, so a wide display can still show bars on the sides.

**1.2.22** · Open **Settings → Admin mode** on the head unit and enter the four-digit
development PIN. The panel shows speed, reading age, gearbox stage, powertrain selection and
engaged gear. [Stationary display tests](docs/cluster-media-handoff.md#admin-mode) let you
check the cluster and passenger picture independently when a vehicle sends no Park message.
The tests need live vehicle signals and five seconds of repeated zero speed. A shift into
Drive, Neutral or Reverse or any motion cancels the tests. The session expires after five
minutes or when you leave Beem-Net. The shared PIN prevents accidental use. Anyone with the
source code can read it.

**1.2.21** · Beem-Net starts its browser services on demand. Switching away closes the phone
link and releases the browser's display buffers. Scan a fresh QR code to reconnect. When the system
hides the app without an active cluster feed, the service allows five seconds for reopening.
The explicit **× Exit** button skips that delay. A failed save can keep the recovery session in memory. An installation check can also
start the service briefly, with a 30-second idle timeout.

The system keeps a listening socket so reopening the app can start the backend. BMW's app manager
may retain the interface. Shared services such as the renderer and network uplink have their own
lifetimes. The 384 MiB temporary browser filesystem grows as used and disappears on backend exit.
The installed engine and saved files use disk space.

The four Beem-Net packages total about 192 MB for a fresh install. Upgrading from 1.2.20 downloads
about 20 MB if the engine is current. The Store now installs protected playback as a required,
separately versioned component. With both Chromium and that component installed, the 1.2.21 app
and service alone total about 2.5 MB. Other Store dependencies may need their own updates.

**iDrive 8 audio** · Beem-Net gives BMW's player a local path for live browser and movie sound.
If the player declines it or never reads it, Beem-Net tries a private loopback stream. The app remembers
the working route until you exit. The same Store download still uses SmartX on iDrive 7.

To check iDrive 8 speakers, park the car, pause playback and open **Settings → Media & Streaming**.
Try **BMW file test (M4A)** first, then **Test tone (1 s)**. The first plays a short local file through
BMW's player. The second sends a tone through Chromium and the live audio bridge. If you only hear the
first, the vehicle can play the file and the live stream still needs investigation. The app can detect
when a player reads audio. Only a listening test can confirm sound in the car.

**New in 1.2.19** · One Store update covers both head units. Widescreen videos send fewer unchanged pixels to
the display. Beem-Net corrects short frame timing delays and retries the last picture if the connection fills
during decoding. The center display still targets 30 fps. Actual playback depends on the site and hardware.

**New in 1.2.18** · Beem-Net requests Android tablet pages by default, including on Netflix.
Fast picture mode starts at a 960-pixel layout at 100% zoom. Sites choose which layout and assets they serve.
If a site asks you to install an app or a player stops working, choose **Settings → Website mode → Desktop**,
then select **Done** and reload the page. The setting applies to all tabs and is saved on the head unit.
Switching modes leaves the page open so you can finish forms or playback before reloading.

This update reduces repeated work when opening tabs, loading resources and selecting the first visible
control with the iDrive knob. When the renderer falls behind while scrolling, Fast mode can send a smaller
picture without changing the page layout. Choose **Picture → Sharp** to keep full capture resolution.

**New in 1.2.10** · The dark start screen puts Media & streaming and Control with phone one tap away.
A warm outline follows the controller. The active tab has an underline, and the selected library section has a bar on its left edge.
Websites that support the browser's dark color preference can use their own dark theme. Images and video keep their original colors.

| | |
|---|---|
| ![Start](docs/media/id8-start.png) | ![A page](docs/media/id8-page.png) |
| The start page | A page, the full width of the iDrive 8 screen |
| ![After a tap](docs/media/id8-page-second.png) | ![Settings](docs/media/id8-settings.png) |
| A tap on the page's link opened the next page | Settings: page zoom from 50 % to 150 %, picture Fast or Sharp |

The screenshots come from `test/id8/e2e_local.js` running Beem-Net on a simulated 2880 × 960 iDrive 8 display.
Chromium loaded the demo from a local server and received simulated touches for scrolling and navigation.

## Where it stands

| Head unit | Tried on a car |
|---|---|
| **iDrive 8** | Simulated display, mock media player and map slot tested with real Chromium. Physical vehicle testing is pending. |
| **iDrive 7** | The owner reported working YouTube audio and Netflix playback on earlier builds, with occasional video stutter. This build still needs a vehicle test. |

New in 1.2.1: the app retries a failed picture stream restart and skips intermediate pictures when the renderer is
busy. Websites see Chromium's video format support. Quick access confirms a pin or unpin once it has been saved.

**Beem-Net 1.2.9** adds direct iDrive scrolling, cuts repeated work during navigation and skips idle redraws. On supported head units it can also read the BMW FrontCCU signal when the renderer does not deliver knob events.

| BMW center controller | Action on a web page |
|---|---|
| Turn | Scroll the page immediately |
| Press | Highlight a visible control, then turn to move between controls |
| Press again | Activate the highlighted control or open its keyboard |
| Tilt right | Switch between scrolling and selection |
| Tilt up or down | Scroll by a larger step |
| Tilt left | Return to the toolbar. Tilt down from the toolbar to return to the page. |

On the start page, menus and keyboard, turn to highlight an item and press to choose it. Fullscreen video keeps its player controls. Touch and the phone remote still work. The controller mapping has been tested with simulated BMW packets and Chromium. Physical support depends on the head unit and firmware.

Beem-Net 1.2.8 raises the iDrive 7 cluster preview limit from 10 to **60 fps**. The source video, head unit and renderer bandwidth determine the displayed frame rate. [Cluster playback and benchmark](docs/cluster-media-handoff.md)

Beem-Net 1.2.7 installs licensed Widevine with the MGU Store update and reports its status in Media & Streaming. [Widevine installation](docs/DRM.md)

Beem-Net 1.2.5 loads saved background tabs on demand, avoids repeated renderer setup during navigation, and reduces the amount of picture data Fast mode processes during fullscreen web video.

The QR phone remote supports English and German and uses the phone browser’s language preference.

Rotate the phone for a wider live preview. **Use phone display** pauses the picture on iDrive while you control the same browser session from the phone. Select **Show on iDrive** on either screen to return to the current page. Phone display starts off and ends when the phone disconnects.

Beem-Net shows the browser picture in Park by default. Version 1.2.3 keeps the center picture available
when the car confirms Park and the live speed signal stays at zero without repeating the reading. For passengers, open **Settings → Media &
Streaming → Passenger video**, then check the acknowledgement while stopped and in Park. Your choice is saved.
The saved choice allows center-screen playback in Drive, including during a dyno session.
Clear the checkbox at any time to return to Park-only viewing.
Its iDrive 7 audio bridge detects sound from Chromium's audio samples and the app retries transient route failures.
The test tone can also show whether sound reached the bridge. Vehicle speaker output still needs an in-car check.

This release skips unchanged language and blocking settings when opening another URL. It starts
independent browser services together when opening a tab and compares unchanged screen regions in blocks when
scrolling or playing video.

New in Beta 4 (1.2.0): **your own Quick access.** The start page opens on six Quick access tiles. Pin any page from
Bookmarks, History or Frequently visited with its **Pin** button (six at most; **Unpin** takes it off); your pins
come first and the built-in tiles fill the rest. Pins are kept on the head unit only.

New in Beta 3:

- **Faster.** The engine draws and decodes on the processor. The app sends a more compressed picture at 960 px
  wide unless you choose **Picture: Sharp** in Settings (1280 px). The page keeps its layout either way and uses
  reduced motion where the website supports it.
- **Quiet when busy.** A slow answer from the engine is said once a minute as "The page is busy ...", not as a
  timeout message each time.
- **Fullscreen on iDrive 7** fills the entire center display in the native layout, including the top edge. Use **− Minimize** to keep the session running or **× Exit** to end it. On iDrive 8 the app fills the area between BMW's status and climate bars.
- **Page zoom below 100 %**: 50, 67, 75, 90, 100, 125, 150 %.
- **English throughout the head-unit interface** when the car language is set to English.
- A logo, a start page and a calmer dark design.
- **Open video sites on the start page** (1.1.1): Invidious (an open-source front end to YouTube; the tile opens
  one public instance - if it is down, pick another from <https://instances.invidious.io/> and bookmark it),
  PeerTube (through Sepia Search) and the Internet Archive's films, next to Wikipedia, DuckDuckGo and YouTube.

Chromium handles web playback and still captures the full page. On compatible
Intel systems with a render device and VA-API 2 libraries, it can try accelerated
decoding. The fullscreen fast path sends the captured JPEG directly into I420
planes in shared memory, skipping RGBA conversion and the large image transfers
through the app. Hardware decode depends on firmware, drivers and access. [BeeMTube2](https://github.com/waliworld/iDrive8-RideTube)
is a separate YouTube player for iDrive 8. Netflix and Disney+ require a supported DRM module and device approval.

### Native MP4 playback preview

Open **Settings → Downloads** and choose **Play natively** on a completed, unprotected H.264 MP4 with optional AAC
audio. The preview uses the existing 32 MiB per-download limit. Playback follows the app's Park and passenger-video
setting. **Close movie** returns to browsing.

This preview needs head-unit-compatible `ffmpeg` and `ffprobe` in `/var/opt/mgu-browser/native-codecs/`. The
head-unit administrator supplies these as executable, root-owned regular files in a root-owned directory, with
group and other write access disabled. The software decoder was tested with FFmpeg 7.1. It delivers I420 video
up to 960 × 540 at 30 fps to the renderer's shared-memory video layer and stereo PCM to the selected vehicle
audio bridge. Vehicle playback performance and speaker output still need a test on the head unit.

### Cluster video preview with MGU Maps

**Current compatibility** · The [Phone map service 1.16.25 package](https://github.com/waliworld/Faster-ida/blob/05655f0ecb07ad97f2ed490051e0930aa8af4dd9/store-packages/waze-on-cluster/component.json)
lists iDrive 7 only. Beem-Net recognizes the iDrive 8 renderer, but the handoff on iDrive 8 needs a compatible
Phone map service. Only the simulated handoff has been verified on that layout. This dependency applies to the
cluster preview. Center-screen browsing and playback run independently.

While parked, enable the phone map in MGU Maps, choose the layout and select **Beem-Net Video**.
Open an unprotected YouTube video in Beem-Net and tap **Play on cluster** beside the tabs.
Beem-Net opens fullscreen and uses the Maps layout. Wait until the picture appears on the
cluster. Then you can leave fullscreen, switch apps or select **− Minimize**. Beem-Net
keeps the video tab and browser service running while the cluster uses them. The center display
stops receiving frames and the phone remote disconnects when the window is hidden.

Reopen Beem-Net and tap **Back to maps** to return the cluster to navigation. In fullscreen,
tap the video to reveal the button. To end playback and return to Maps in one step, select **× Exit**.
Other placements and connection details remain under **Settings → Media & Streaming → Cluster**.

Beem-Net waits for the map service to release its outputs before sending video. The iDrive 7 renderer supports
style windows and the upper panel. The iDrive 8 renderer uses the advertised center map slot. Leaving Park,
losing vehicle signals or closing the source tab returns the cluster to navigation. Protected streams such as Netflix stay on the center
screen. The handoff requires compatible Maps and renderer services and still needs vehicle testing.

[Media interface and bench clip](docs/cluster-media-handoff.md)

The previous release is kept as [`beta2`](https://github.com/waliworld/Beem-Net/releases/tag/beta2).

## Install

1. In MGU Store, add **`waliworld/Beem-Net`** and choose **Releases**. If you already selected **Branch → main**
   and see no packages, remove just that source and add the repository again on **Releases**. Keep the app installed.
2. Install or update **Beem-Net**. The Store also installs the Beem-Net service, protected playback, Chromium engine (about 172 MB),
   internet uplink and renderer as needed.
3. Restart the head unit, then open **Beem-Net**.

**Direct install from main.** As an alternative for a new install, add this URL as the only Beem-Net source.
It lists the same four packages and checksums as Releases.

```
https://raw.githubusercontent.com/waliworld/Beem-Net/main/catalog.json
```

**Branch builds.** If you want to keep **Branch → main**, refresh the source to see the app. Also add the
following HTTPS source once for the service, protected playback and engine, then install Beem-Net. The Store builds the app
on the head unit with the pinned public kit. The engine alone exceeds the Store's 64 MiB repository download
limit, so the Store downloads the native packages separately. Keep both sources for updates.

```
https://raw.githubusercontent.com/waliworld/Beem-Net/main/runtime.json
```

If it does not open a page, a photo of what the screen says is what helps.

## What is different from upstream

- **The app** is built with the public app kit at the version that knows iDrive 8 - it makes one package with
  each unit's screen description - and places its page for the iDrive 8 screen too
  ([src/browser_layout.js](src/browser_layout.js)); on iDrive 7 the placement is upstream's.
- **The service** uses upstream's 0.16.1 package with updates from [src/](src/) and [runtime/](runtime/) and a
  rebuilt [audio bridge](native/audio_bridge.c) and [video helper](native/video_planes.c). The release builder checks the bridge's ABI before packaging it.
- **The engine** is upstream's published Chromium package, byte for byte.
- **Protected playback** contains the licensed Widevine module. All four packages declare support for iDrive 7 and 8.

[tools/release.py](tools/release.py) puts the release together and checks every upstream file against its
sha256 on the way.

## Good to know

- It is a browser on a car's head unit. It runs as its own unprivileged user inside Chromium's sandbox, but it has
  had no outside security review (upstream says so too, in [SECURITY.md](SECURITY.md)). Do not sign in to anything
  you would mind losing.
- Upstream can keep passwords and has a phone remote. Both are off unless you turn them on in its settings; leave
  them off on a customer's car.
- The package ids are upstream's (`mgu_browser`, `mgu-browser`, `mgu-browser-engine`), so the service and the app
  recognise each other. **On an iDrive 7 car use this source or upstream's, not both**: the two publish packages
  under the same names.

## Build and test on a computer

    git clone https://github.com/cauliflowermossgrape/idrive7-apps.git kit-checkout
    git -C kit-checkout checkout f54fc279d309ca12eba129b676d755c6f02f5a06
    node --test test/*.test.js test/id8/*.test.js
    python3 tools/release.py --kit kit-checkout        # dist/release/

`tools/build_store.py` refuses to run as root.

For an **end-to-end browser test**, unpack the engine package to `/var/opt/mgu-browser-engine/versions/0.1.0/`.
Chromium is linked to that path. Follow the [development notes](docs/DEVELOPMENT.md) to start `dev/backend.js`
as an unprivileged user. Give each run a fresh temporary `MGU_BROWSER_DATA` directory so a saved tab cannot
restore the second page from a previous run. Then run
`node test/id8/e2e_local.js <stage of build_store.py --keep-stage> <the backend's socket>`.
The test checks page display, scrolling and opening a link by touch.

To check iDrive 8 audio on Linux, point `MGU_TEST_CHROMIUM` at the sandboxed Chromium launcher and
`MGU_AUDIO_BRIDGE` at the compiled helper, then run `node test/id8/chromium_audio_smoke.js`. It sends a
one-second 440 Hz test tone through the native bridge and checks the samples received by a mock BMW player.
Repeat with `--loopback` to simulate a player rejecting the pipe. The release workflow also runs
`node test/id8/player_pipe_smoke.js <extracted runtime files directory>` before publishing from `main`.
BeeMTube2's [vehicle-tested player sequence](https://github.com/waliworld/iDrive8-RideTube/blob/b43844f8324436eea47ed6a106a9b29d56acb05e/native/jap-ridetube-d/README.md#sound-on-idrive-8-050-soundjs)
uses a local M4A file. Beem-Net uses that sequence for its file test and sends live WAV audio over a
temporary named pipe or loopback. Physical vehicle testing of Beem-Net on iDrive 8 is still pending.

## Credits and licence

- **MGU Browser** by Leon Pllana and contributors - the browser. MIT.
- **idrive7-apps** by cauliflowermossgrape and contributors - the app kit. MIT.
- **MGU Store** by robertnisipeanu - how it is installed.
- The iDrive 7 + iDrive 8 release by **Waliworld #tunedbywali**.

MIT, see [LICENSE](LICENSE); third-party notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and
[licenses/](licenses/).
