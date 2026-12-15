# Maps, navigation and road alerts

Choose **Maps & traffic** on the start page or the paired phone remote. Enter a
city and country, or coordinates such as `48.8566, 2.3522`. For a route,
add an optional destination in that area.

- **On iDrive**, Waze Live Map and Google Maps open the provider's website.
  Coordinates center the Waze map and request Google's traffic layer. A name
  opens the provider search. Confirm the place in the site if necessary.
- **On the phone**, choose Waze or Google Maps and confirm the destination in
  the app. From the car, choose a provider under **Start a route on your phone**
  and scan the QR. From the paired phone, use the provider button directly.
  An installed app, phone settings, location permission and regional coverage
  determine whether navigation starts or a preview or search appears.
- **For police reports**, disconnect CarPlay or Android Auto while parked,
  then open Waze on the phone. Under **Settings → Alerts and reports → Reports
  → Police**, enable **Show on map** and **Alert while driving** where offered.
  Reconnect the phone. Waze decides which alerts to show and announce.
  [Waze alert preferences](https://support.google.com/waze/answer/13786535?hl=en)
  and [CarPlay limitations](https://support.google.com/waze/answer/9123774?hl=en).

Entering an area constructs links locally. There is no geocoder, background
location watcher, alert poll or downloaded world database in Beem-Net.
Region selection sets the map search or route destination. It cannot limit
the provider's internal requests. An opened website can retain history under
the browser's normal settings. A route QR contains the destination and can be
read by anyone who sees it. Use **Clear** to remove it.

## Parked desktop test

[PC tab preview](tab-preview.md) lets a computer send a selected tab to the
MGU Maps video window. This can test an emulator screen in Park. The preview
does not supply navigation data to MGU Maps.

## Why there is no separate police widget

The Waze app can show and announce police sightings. A free app download does
not expose its underlying report database. The head unit runs Linux and
Chromium. Its default tablet mode changes web presentation, and cannot run
an Android APK. The [Waze Live Map](https://developers.google.com/waze/iframe)
provides a provider-rendered traffic view. [Waze deep links](https://developers.google.com/waze/deeplinks)
and [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)
open navigation on the user's device.

The [Waze Data Feed](https://support.google.com/waze/partners/answer/13458165?hl=en)
and [Traffic View](https://support.google.com/waze/partners/answer/13658466?hl=en)
specifications list collisions, hazards, jams and closures. Neither lists
police sightings. [Navigation Connect](https://developers.google.com/maps/documentation/navigation/connect/handle-trip-data)
documents trip progress and route changes. Its published trip payload has no
police alert field. A stopped car, emergency vehicle or speed camera is not
evidence of a police report.

MGU Maps receives projected navigation. Its local guidance file describes
turns and arrival information. It provides no police report channel. This
release does not write into that file, request a map hold for alerts or place
unverified warnings on the instrument cluster. A dedicated widget would need
a documented, authorized source with regional coverage, timestamps and
positions, plus support for displaying alerts in the receiving app.

## Checking renderer performance

Open **Media & Streaming** after testing playback. When MGU Render supplies
statistics, **Renderer at open** shows the latest center renderer FPS, average
and maximum rendering time per frame before the menu opened. This is a
renderer sample, independent of the video's encoded rate and cluster output.
The browser targets about 30 fps and the cluster requests up to 60 fps.
An idle page does not need continuous paint updates.
