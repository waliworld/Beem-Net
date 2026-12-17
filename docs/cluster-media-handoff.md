# Beem-Net media input for Faster-ida

The source selector defaults to **Waze / Navigation**. The [MGU Maps installation guide](https://github.com/waliworld/Faster-ida/blob/05655f0ecb07ad97f2ed490051e0930aa8af4dd9/docs/mgu-maps-install.md) covers iDrive 7. The current [Phone map service 1.16.25 manifest](https://github.com/waliworld/Faster-ida/blob/05655f0ecb07ad97f2ed490051e0930aa8af4dd9/store-packages/waze-on-cluster/component.json) lists only `ID7`. An iDrive 8 renderer alone cannot acknowledge a map hold.

With a compatible MGU Maps installation, follow these steps while stopped in Park.

1. In MGU Maps, enable **Phone map**, set the size and position, and wait for the map to appear. Leave the style's map window open if using MGU Styles.
2. Select **Beem-Net Video** in Maps. This releases the control connection. The map remains visible until Beem-Net has a picture.
3. Open an unprotected YouTube watch video in Beem-Net and tap **Play on cluster** beside the tabs or in fullscreen. This uses the Maps layout by default and respects a manually selected placement.
4. Wait for the picture on the cluster. You can then exit fullscreen, open another tab, switch apps or select **− Minimize**. Home, typing a new address and moving through browser history from the playing tab open another tab. Keep the original tab open. Following a link that replaces the video in that tab ends the feed.
5. Reopen Beem-Net and select **Back to maps** to release the cluster. In fullscreen, tap the video to reveal the button. Close the browser after that to end the session.

### Quick sizing

Choose **50%**, **75%** or **Fit** next to **Play on cluster** before or during
playback. Tap the fullscreen video to reveal the controls. Fit uses the largest
uncropped picture inside the selected Maps or MGU Styles window. The smaller
choices scale both dimensions around the same center. Beem-Net saves this
preference locally. To enlarge the window itself, adjust the layout in MGU Maps.

If the renderer advertises `video_zoom`, **Zoom** cycles through 100%, 125%
and 150% while a layer is live. Zoom crops the edges inside the selected size
and resets when that layer closes. Neither control changes the stream resolution,
restarts playback or releases the map hold.

### Background playback

Select **− Minimize** to hide the window. Only a video already playing on the cluster can continue sending frames while hidden. Beem-Net keeps the original browser process, video tab, active audio connection and Park signal subscriptions. It releases center controls and disconnects the phone remote. The background connection accepts frame requests for the selected tab, audio status and release, and shutdown. A new video, a replaced player, protected media or a different tab cannot supply substitute pixels.

Reopen Beem-Net and select **× Exit** to end playback and return the cluster to Maps in one step.

Background playback requires confirmed Park and fresh vehicle signals. An admin test ends on hiding the window. If playback stops or the original source stops supplying pictures for two seconds in the background, the browser connection closes. A system shutdown or termination of the app also ends playback.

Run `MGU_CLUSTER_BACKGROUND_SECONDS=375 node test/cluster_video_benchmark.js` to test hidden playback, center frame suppression, tab switching and release on pause with a generated video and simulated services.

### Playback interruptions

**Media & streaming** shows **Sent to cluster** during playback once a full second of frames is available. It counts pictures sent by Beem-Net. The display may show fewer frames. **Center UI at open** is a snapshot of the center display when opening Settings. A low reading on a static page is expected.

MGU Maps waits 800 ms after hiding the last page before releasing its connection. When Maps is busy or its connection breaks, Beem-Net tries up to three times to reconnect. A renderer restart also requires a new handoff. Each attempt checks eligibility, reads the current placement and waits for Maps to release the window before sending fresh pictures. If Maps stays busy, select **Beem-Net Video** in Maps and tap **Play on cluster** again. **Back to maps** cancels pending retries.

Beem-Net waits for the next decoded picture during brief seeks and buffering, within the renderer’s 500 ms limit. A pause, a protected video or loss of Park still stops the feed. A longer interruption releases the map window until the video resumes.

When Chromium reports that playback is waiting at a gap, Beem-Net can advance up to 250 ms into the next segment if at least half a second of playable data is already buffered. After a four-second stall it can try a larger step of up to 500 ms. A 30-second cooldown prevents repeated seeks at the same gap. A new waiting event at a later gap can recover earlier once playback has advanced by at least two seconds. Both checks apply to visible, seekable, unprotected videos of finite duration. They leave ordinary network buffering to the player.

If the player reports an error or stops advancing for 12 seconds, use **Retry video** on YouTube. It requests the last known playback second for that video. The site decides whether to honor it. Other sites offer **Reload page**. If the page leaves fullscreen during recovery, tap **Play on cluster** again.

Run `node test/cluster_video_benchmark.js` with Chromium and FFmpeg installed to test two 180 ms gaps between H.264 segments. The test checks that playback crosses both gaps without giving up the Maps window. For troubleshooting, setting `MGU_BROWSER_DIAGNOSTICS=1` on the backend enables startup page samples and render performance files. Normal launches skip these writes.

Run `MGU_CLUSTER_SOAK_SECONDS=375 node test/cluster_video_benchmark.js` to check continuous output through repeated video loops on a simulated iDrive 7 display. The test samples both displays every five seconds and fails on an unexpected map release.

On iDrive 7 Beem-Net can follow the standalone map, the style's window or the upper panel. It sends the current `host_token` with a hosted layer or move when the renderer provides one. A change of grant invalidates a held automatic placement, even if its coordinates stay the same. Legacy renderers can omit the token.

On iDrive 8 the renderer advertises a center `map` target, typically 874 × 749. Beem-Net fits the picture inside the reported rectangle and waits for the map hold. A compatible Maps service is required. The iDrive 8 handoff has been tested with simulated services. Actual firmware acceptance, speaker output and display latency need vehicle testing. Protected media such as Netflix stays on the center display.

In Beem-Net, open **Settings → Media & Streaming → Cluster** to see the cluster status and the renderer’s reason if it refused or stopped the video. Beem-Net shows the last stop reason after returning to navigation and clears it when you choose a source or video resumes.

## Sample and clocks

[Download the two-second synthetic clip](media/cluster-switch-fixture.mp4). It contains a moving FFmpeg test pattern and a 440 Hz tone generated for bench testing. The video is H.264, 320 × 180, 60 fps, with 120 frames. The MP4 video time base is 1/60000 second. Frame presentation times are 0, 1000, …, 119000 ticks (0 through 1983.33 ms). Audio is stereo AAC at 48 kHz. The fixture can be used in isolation without a YouTube account.

Chromium decodes the live page. Beem-Net fits the picture inside a 320 × 180 preview and sends up to 60 frames per second to the cluster renderer's existing Unix stream socket. It writes one video layer and binary F packets (reference 1, increasing sequence, zero dirty rectangles). Each packet contains 86,400 bytes of limited-range BT.601 4:2:0 pixels, with Y first, then U and V side by side in each chroma row. Playback audio follows Chromium's vehicle audio route. The cluster service receives pixels only. Protected media is excluded from capture.

Beem-Net 1.2.8 requests a 60 fps video layer. Chromium signals a new picture through `requestVideoFrameCallback` so a 30 fps source normally sends 30 distinct pictures per second. The preview has its own timer independent of the 100 ms UI visibility check. Only one capture can be in progress. The frontend skips work while the renderer socket is backed up and respects the renderer’s `fps_cap` until it is cleared. The center browser view keeps its existing 30 fps target.

From 1.2.29 the browser watches for one presentation while a frame travels to
the renderer. Only a timestamp is kept. If a new picture is ready, the next
request rechecks eligibility and samples the current picture immediately.
Socket drain wakes the sender without rescheduling the original frame deadline.
Use `MGU_CLUSTER_DELAY_MS=40 node test/cluster_video_benchmark.js` to simulate
40 ms of extra delay per request during a 30 fps sample on a local test clip.

Run `node test/cluster_video_benchmark.js` on Linux with FFmpeg and Chromium installed. The test uses local generated 30 and 60 fps clips in an intercepted watch page, sends the center picture and cluster preview over IPC, and counts consecutive pixel changes at a simulated renderer socket. It checks pause and navigation release on the iDrive 7 hosted and upper panel layouts and the iDrive 8 map slot. Set `MGU_BROWSER_BINARY` and `MGU_BROWSER_BACKEND` to benchmark a specific engine and backend directory.

The renderer frame identifier is a sequence number. It carries no presentation timestamp. The producer measures capture age in monotonic milliseconds and discards captures over 500 ms old. For decoder-to-display age on a bench, record the decoded frame time and the renderer presentation time against a common monotonic clock. Compare each placement separately and record skipped sequence numbers and gauge frame gaps. Socket writes alone cannot measure display latency.

## Source ownership

The native map service admits one owner at a time. Maps on Cluster normally closes its control connection when its page is hidden. While Beem-Net is in the foreground and an eligible frame is available, it opens the control socket and waits for Maps to report its status. The automatic layout requires `cluster: 1` and a valid `map_window` on `map` or `panel`. For a hosted window it also checks the renderer's current host. It fits the preview before requesting the hold, since the window disappears from the Maps status during the hold. Full panel playback leaves rows 646–719 free. The control messages only request and release the hold. Saved Maps settings stay set by Maps on Cluster.

| Event | Beem-Net action |
|---|---|
| First eligible picture | Read the active layout with `map_held: 0`. Send `hold-map` with `on: 1` after another eligible frame is available. Wait for `map_held: 1` before publishing a picture. |
| Playing | Renew once per second on that same connection while fresh frames arrive. Fit within the advertised theme window or standalone map slot. |
| Leave fullscreen or hide the window during established playback | Keep the same video element, map hold and renderer placement while the vehicle remains parked. |
| Pause, end, or change source to Waze | Drop the layer. Use the next renderer status reply as a barrier after the drop, then send hold-map with on equal to 0 and close the control connection. If the renderer stops answering, close its connection after 500 ms. |
| Resume while Beem-Net is open | The selected video reacquires a fresh hold before sending more pictures. |
| Owner disconnect, missing hold support, or lost acknowledgement | Stop the preview. The map service releases its hold on owner disconnect and expires an unrenewed hold after three seconds. |
| Applied style window changes while video is active | Drop the layer and release the hold. Read the new window before sending more video. |
| Leave Park or lose valid vehicle signals | Clear cluster video selection and release its renderer layer and map hold. Returning to Park requires selecting video again. |

In the theme case the layer is marked as hosted map content. In standalone mode the producer uses the advertised map target. The video layer is nonexclusive and does not contend for a slot held by BMW. Actual visibility of gauges and warning layers must be checked with the chosen style and vehicle.

## Vehicle signals

Normal cluster playback requires an explicit Park reading and zero speed for three seconds.
Speed comes from `Vehicle2.statusCarSpeed2` and expires after 2.5 seconds. Gear events come
from `VehicleInformation`. Disconnecting the provider clears its readings. The center-screen
passenger setting never grants cluster permission.

| Admin mode field | BMW message and field | How to read it |
| --- | --- | --- |
| Gearbox stage | `statusGearboxDrive.statusActualStageDrive` | P = 1, R = 2, N = 3, D = 4 |
| Powertrain selection | `DataPowerTrain2.statusGearSelectionDrive` | N = 1, R = 2, P = 3, NP = 4, forward gears = 5–13 |
| Engaged gear | `statusGearboxDrive.statusActualGearDrive` | R = 1, N or P = 2, forward gears = 3–12 |

The panel shows the raw value followed by its interpretation. Either of the first two fields
can confirm Park. An engaged gear can block a conflicting Park reading. NP alone cannot
distinguish Neutral from Park. If a parked vehicle disagrees, record the three rows, speed,
reading age, model and iDrive version before leaving the screen.

## Admin mode

In Settings, **Admin mode** is immediately to the left of **Done**.
See the [iDrive 7 settings screen](media/admin-settings.png) and the
[iDrive 8 PIN keypad](media/admin-pin.png) rendered by the head-unit simulator.

1. Park the vehicle, secure it and open **Settings → Admin mode**. Enter the development PIN
   using touch or the iDrive controller and choose **Unlock**. Three incorrect attempts start
   a 30-second cooldown.
2. Check the live readings. Both providers must be online. The test requires five seconds
   of exact zero speed with no gap longer than 1.5 seconds. A vehicle whose gear provider
   sends neither event can use this stationary test. A conflicting or ambiguous gear
   without a clear Park confirmation keeps the tests locked.
3. Enable **Passenger test** for the center picture or **Cluster test** for the cluster.
   For the cluster, select the layout using the cluster button, then return to playback.
   The existing Maps handoff and video compatibility requirements still apply.
4. Select **Lock now** to end the session. It also ends after five minutes or when the
   app leaves the foreground. Motion, a non-Park gear or loss of valid readings cancels
   active tests. The app discards test permissions and releases the test's cluster source.
   The saved passenger acknowledgement stays unchanged.

[Map-side contract](https://github.com/waliworld/Faster-ida/blob/05655f0ecb07ad97f2ed490051e0930aa8af4dd9/docs/beem-net-media.md) · [Renderer protocol](https://github.com/waliworld/Faster-ida/blob/05655f0ecb07ad97f2ed490051e0930aa8af4dd9/native/cluster-render/PROTOCOL.md)

## PIN-protected gear simulation

On a development computer with Node.js 18 or newer and Unix socket support, run
`node dev/cluster-gear-debug.js`. Enter the debug PIN at the prompt. The simulator
sends synthetic frames through Beem-Net's cluster-video client in simulated P, D,
N, R, and P. It verifies frame delivery and the switch back to navigation on
both the cluster panel and HUD routes.

The debug command uses temporary sockets with simulated services. It cannot send
frames to a vehicle or change the head unit's test permissions.
