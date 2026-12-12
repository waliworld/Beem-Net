# Beem-Net media input for Faster-ida

The iDrive 7 source selector defaults to **Waze / Navigation**. Beem-Net offers the theme's hosted map window and the standalone map slot for fullscreen, unprotected YouTube playback in Park. Choosing navigation releases Beem-Net's picture so the active phone map can resume.

## Sample and clocks

[Download the two-second synthetic clip](media/cluster-switch-fixture.mp4). It contains a moving FFmpeg test pattern and a 440 Hz tone generated for bench testing. The video is H.264, 320 × 180, 60 fps, with 120 frames. The MP4 video time base is 1/60000 second. Frame presentation times are 0, 1000, …, 119000 ticks (0 through 1983.33 ms). Audio is stereo AAC at 48 kHz. The fixture can be used in isolation without a YouTube account.

Chromium decodes the live page. Beem-Net fits the picture inside a 320 × 180 preview and sends up to 60 frames per second to the cluster renderer's existing Unix stream socket. It writes one video layer and binary F packets (reference 1, increasing sequence, zero dirty rectangles). Each packet contains 86,400 bytes of limited-range BT.601 4:2:0 pixels, with Y first, then U and V side by side in each chroma row. Playback audio follows Chromium's vehicle audio route. The cluster service receives pixels only. Protected media is excluded from capture.

Beem-Net 1.2.8 requests a 60 fps video layer. Chromium signals a new picture through `requestVideoFrameCallback` so a 30 fps source normally sends 30 distinct pictures per second. The preview has its own timer independent of the 100 ms UI visibility check. Only one capture can be in progress. The frontend skips work while the renderer socket is backed up and respects the renderer’s `fps_cap` until it is cleared. The center browser view keeps its existing 30 fps target.

Run `node test/cluster_video_benchmark.js` on Linux with FFmpeg and Chromium installed. The test uses local generated 30 and 60 fps clips in an intercepted watch page, sends the center picture and cluster preview over IPC, and counts consecutive pixel changes at a simulated renderer socket. It checks pause and navigation release on both routes. Set `MGU_BROWSER_BINARY` and `MGU_BROWSER_BACKEND` to benchmark a specific engine and backend directory.

The renderer frame identifier is a sequence number. It carries no presentation timestamp. The producer measures capture age in monotonic milliseconds and discards captures over 500 ms old. For decoder-to-display age on a bench, record the decoded frame time and the renderer presentation time against a common monotonic clock. Compare each placement separately and record skipped sequence numbers and gauge frame gaps. Socket writes alone cannot measure display latency.

## Source ownership

The native map service admits one owner at a time. Maps on Cluster normally closes its control connection when its page is hidden. While Beem-Net is foreground and an eligible frame is available, it requests the free control connection. If another app owns it, Beem-Net returns the source choice to navigation. No saved Maps device preference changes.

| Event | Beem-Net action |
|---|---|
| First eligible picture | Wait for a status with map_held equal to 0. Send hold-map with on equal to 1. Wait for map_held equal to 1 before publishing a picture. |
| Playing | Renew once per second on that same connection while fresh frames arrive. Fit within the advertised theme window or standalone map slot. |
| Pause, ended, hidden page, or source changed to Waze | Drop the layer. Use the next renderer status reply as a barrier after the drop, then send hold-map with on equal to 0 and close the control connection. If the renderer stops answering, close its connection after 500 ms. |
| Resume | An eligible fullscreen source reacquires a fresh hold before the next picture. The browser's ordinary play, pause, seek, mute, and exit controls apply. |
| Owner disconnect, missing hold support, or lost acknowledgement | Stop the preview. The map service releases its hold on owner disconnect and expires an unrenewed hold after three seconds. |
| Leave Park or lose foreground | Clear cluster video selection and release its renderer layer and map hold. Returning to Park requires selecting video again. |

In the theme case the layer is marked as hosted map content. In standalone mode the producer uses the advertised map target. The video layer is nonexclusive and does not contend for a slot held by BMW. Actual visibility of gauges and warning layers must be checked with the chosen style and vehicle.

## Vehicle signals

Beem-Net reads speed from Vehicle2.statusCarSpeed2 and Park from VehicleInformation.statusGearboxDrive or DataPowerTrain2. Readings must indicate Park and speed at or below 0.05 km/h for three seconds. Speed expires after 2.5 seconds. Gear is notify-only and is invalidated when its provider disconnects. Missing or conflicting signals disable the picture. The map hold is independent of eligibility. The center-screen passenger setting does not grant cluster permission. Faster-ida's linked interface exposes no trusted stationary dyno or workshop-mode signal for Drive.

[Map-side contract at 8aed862](https://github.com/waliworld/Faster-ida/blob/8aed862/docs/beem-net-media.md) · [Single-owner control socket](https://github.com/waliworld/Faster-ida/blob/8aed862/native/waze-on-cluster/src/control.cpp)

## PIN-protected gear simulation

On a development computer with Node.js 18 or newer and Unix socket support, run
`node dev/cluster-gear-debug.js`. Enter the debug PIN at the prompt. The simulator
sends synthetic frames through Beem-Net's cluster-video client in simulated P, D,
N, R, and P. It verifies frame delivery and the switch back to navigation on
both the cluster panel and HUD routes.

The debug command uses temporary sockets with simulated services. On the vehicle,
the source switch uses the head unit's Park signals.
