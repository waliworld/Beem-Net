# Preview a desktop tab on the cluster while parked

Beem-Net 1.2.31 can display one shared desktop browser tab in the video
window provided by MGU Maps. The desktop runs the page or Android emulator.
The head unit receives pictures only. The helper is optional and runs on the
computer. Beem-Net starts no extra service at boot.

## First test

1. Park and connect the computer and BMW to the same trusted private Wi-Fi.
   Use a network that allows communication between clients. The preview code
   and pictures travel over unencrypted HTTP. Avoid public networks, personal
   information, account screens and sensitive routes.
2. In MGU Maps, enable the phone map, choose a layout and select **Beem-Net
   Video**. This requires a compatible phone map service and renderer.
   End any current Beem-Net video with **Back to maps**.
3. On a computer with [Node.js](https://nodejs.org/) 22 or newer, extract
   [beem-tab-preview.zip](https://github.com/waliworld/Beem-Net/releases/download/catalog/beem-tab-preview.zip).
   Open a terminal in the extracted folder, which contains both `dev` and
   `src`. A checkout of the same Beem-Net version works too.
4. On iDrive select **Control with phone → PC tab · Park only**. Run the
   displayed command on the computer using the address shown in your car.
   For example, `node dev/tab-preview.js 192.168.1.20`. No npm install is needed.
5. Open the printed loopback link in desktop Chrome or Edge. Enter the five
   groups of the preview code within two minutes. The phone remote QR and its
   address are separate credentials. Keep those private.
6. Select **Choose a tab** and share a simple test page. Keep the helper visible
   in a separate window. Check the status on iDrive. A successful upload alone
   does not confirm that Maps has granted a window.
7. Select **End preview** or **Stop sharing** to release the display. Choose
   **End connection** to shut down phone control too. Stop the computer helper
   with Ctrl+C. A new preview needs a new code.

The receiver accepts a fixed 320 × 180 picture and keeps only the latest
frame. The helper sends up to 10 pictures per second, about 0.86 MB/s before
protocol overhead. It sends no audio or touch input. The normal YouTube
capture path keeps its existing frame rate. The preview requires Beem-Net
to stay open on the preview panel with confirmed Park and fresh zero speed.
Leaving the panel, losing Park or losing the feed ends the preview. If a
hotspot isolates clients, use another private network. Avoid forwarding
ports or publishing the local address.

## WasmDroid and Waze

[WasmDroid](https://github.com/Aditya1404Sal/wasmdroid#readme) runs Android
in the browser that opens it. For a bench test open [the online emulator](https://wasmdroid.dev/)
in its own desktop tab. It needs WebGL2, WebAssembly JSPI and 2 GB of guest
memory plus browser resources. Allow time for the Android image to load before
requesting a preview code. Try the Android home screen first.

WasmDroid supports ARM64 apps and its own file picker for APKs and bundles.
Only install software you have verified and have permission to use. Keep
setup and sign-in off the shared screen. No Android image, Waze binary,
login or emulator relay is bundled with Beem-Net. The third-party listing
for Waze 4.92.0.3 mentions ARM64, which does not establish that the old
client will connect or that the APK is authentic.

The preview has no GPS bridge to the vehicle, turn data, automatic positioning
or police report API. Waze operation, GPS and alerts in WasmDroid have not
been verified. Only share content you have permission to display. See the
[Waze terms](https://support.google.com/waze/answer/12373727?hl=en).
For navigation in motion use the [phone map and supported Waze alerts](https://github.com/waliworld/Beem-Net/blob/main/docs/navigation.md).
