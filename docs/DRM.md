# DRM and an administrator-provisioned Widevine CDM

The public Chromium engine **0.1.0 contains no Widevine CDM**. Chromium's EME
API and H.264/AAC decoders are present; a proprietary key system is a separate
component. The default local check on Chromium 156 returns
`com.widevine.alpha: NotSupportedError`, while the standards ClearKey key system
is accepted. An account with a streaming provider does not install a CDM.

The browser can now register an **already authorized, separately provisioned
Linux x86_64 CDM directory** at the next engine start. It never downloads,
extracts, redistributes, patches or decrypts a CDM. Only use a module whose
license permits the intended installation and use. Device integration and
provisioning remain subject to Google's and the content provider's requirements.

## Install Widevine with the Store update

The Beem-Net 1.2.7 Store release carries licensed Widevine within its required
runtime package. Update Beem-Net from **Releases** and reopen it. On an HTTPS
page, open **Settings → Media & Streaming** to check whether Chromium loaded it.

The release workflow reads the vendor files from the `mgu-browser@1.2.7.tgz`
catalog asset and verifies each file against `tools/widevine-release.sha256`.
The first build uses the pinned official Chrome package as its source.
Use the licensed vendor directory to build an authorized release locally, with
the app kit at the revision pinned in `tools/build_store.py`.

```sh
python3 tools/release.py --kit /path/to/kit --widevine-dir /path/to/WidevineCdm \
  --out /path/to/licensed-release
```

The output contains the catalog, app, runtime, and engine packages. The
catalog uses relative artifact URLs for hosting those files together. Supply
`--base https://your-catalog-host/path/` to write absolute artifact URLs.
Publish the bundled build to a Store source covered by your distribution
agreement. On head units already using Beem-Net, distribute updates through
the source that originally installed it. MGU Store tracks that source by app
ID.

An administrator with SSH access to an existing Beem-Net head unit can also
transfer the bundled runtime over the network and install it with MGU Deploy.
With engine 0.1.0 already installed, the runtime is the only package needed to
add the bundled CDM. For example, run this on the head unit after copying the
runtime to `/tmp`.

```sh
/var/opt/mgu-deploy/mgu-deploy.sh install --artifact /tmp/mgu-browser@1.2.7.tgz --yes
```

An administrator's explicit `cdm.json` selection takes priority. If there is
no explicit selection, the backend prefers the bundled module and can also
load the separately installed USB component. A build without `--widevine-dir`
uses the standard public packaging.

## Install the separate USB component through MGU Store

1. Update Beem-Net and its runtime to **1.2.6 or later** from **Releases**.
2. Extract the private Widevine ZIP at the root of a USB stick. It should contain `mgu-repo/beem-net-widevine/catalog.json`.
3. With the vehicle parked, plug in the stick. Open **MGU Store → USB → Beem-Net Widevine (private USB)** and install it.
4. Close Beem-Net fully and reopen it. On an HTTPS page, open **Settings → Media & Streaming**. The check shows the Widevine version or a load error. Try your streaming service after the check reports that Widevine was detected.

The USB component contains the original vendor files. MGU Deploy owns the
installed version and Beem-Net checks its location and permissions at startup.
Build the separate USB ZIP on Linux from a licensed `WidevineCdm` directory as
follows. This option can also be used with builds that omit the vendor module.

```sh
python3 tools/build_widevine_usb.py /absolute/path/to/WidevineCdm --out beem-net-widevine-usb.zip
```

For a newer vendor build, increment the USB component version with
`--package-version`. Store rollback or removal takes effect on the next browser
launch. An administrator's explicit `cdm.json` selection takes priority.

## Manual head unit configuration

An administrator supplies the CDM outside the browser's temporary `work`
filesystem and creates this root-owned file:

`/var/opt/mgu-browser/cdm.json`

```json
{"directory":"/var/opt/mgu-browser-cdm/authorized-version"}
```

The configuration and module must be readable by backend UID 3911; root-owned
0644 files and 0755 directories are sufficient. A root-only 0600 configuration
will be rejected by the unprivileged runtime.

The supplied directory must contain its original `manifest.json` and
`_platform_specific/linux_x64/libwidevinecdm.so`. Every path component, the
manifest, library and configuration must be root-owned, without symlinks or
group/world write permission. The manifest must declare the version, CDM
module/interface/host versions and a compatible platform. The runtime checks
ELF format and x86_64 architecture without executing the library in Node.
Chromium performs the actual CDM ABI and loading checks in its existing sandbox.
These file checks do not authenticate a vendor signature or establish license
rights; provisioning is an administrator action.

Close the browser and restart its backend after changing the configuration.
No filename, native-library path or launch argument is accepted through the
website or app IPC. Removing `cdm.json` returns selection to the bundled or
separately installed module on the next browser start. Module updates follow
the runtime or component package that installed it.

On a development laptop, an explicit `MGU_BROWSER_CDM_DIRECTORY` selects the
already provisioned directory for the emulator and the probes below. Its files
may belong to the current development user or root, with the same no-write and
no-symlink requirements. This environment variable is not a headunit app setting.

## What the browser checks

On Linux, Chromium discovers CDMs before locking down its zygote sandbox.
The runtime writes Chromium's fixed
`WidevineCdm/latest-component-updated-widevine-cdm` JSON hint into the new private
profile, pointing at the validated directory. It replaces a restored hint with
an empty selection if no directory is configured. It neither copies a native
module into the profile nor disables the sandbox or TLS verification.

The media check calls `requestMediaKeySystemAccess` and **`createMediaKeys`**.
Its result distinguishes:

- `no-cdm`, `configured`, or `configuration-rejected`: local provisioning state.
- `recognized`: the browser created a Widevine `MediaKeys` object.
- `unavailable`, `eme-unavailable`, `insecure-context`, or `timed-out`: capability
  check result, with a fixed DOM exception name when available.

The app does not receive native-library paths or page-provided error messages.
`protectedPlaybackVerified` remains false in a capability result. Creating
`MediaKeys` does not test a license, decryption, provider account, video output,
hardware robustness, HDCP, VMP, or vehicle speaker output.

## Local diagnostic and optional public test playback

```sh
node test/drm_engine_probe.js
node test/drm_engine_probe.js --require-widevine
```

The default probe serves its own loopback page, creates a fresh profile and
prints capabilities. It does not contact a license service. The second command
fails if a Widevine `MediaKeys` object cannot be created. Select an installed
browser with `MGU_BROWSER_BINARY` or the probe's positional binary argument.

An explicitly requested public Shaka/Sintel encrypted playback test is available
when an authorized CDM and a local official Shaka compiled player have already
been provided:

```sh
MGU_BROWSER_CDM_DIRECTORY=/absolute/authorized/cdm \
MGU_SHAKA_SCRIPT=/absolute/public/shaka-player.compiled.js \
MGU_DRM_OUTPUT=/absolute/diagnostic-output \
node test/drm_engine_probe.js --playback
```

Only `--playback` contacts the official public Shaka/Sintel stream and test
license endpoint named in `test/drm_fixture.html`. It requires advancing playback,
decoded frames, a successful license response, usable key status and nonblank
projected pixels before marking that particular test successful. The report
contains only capability and playback measurements.

On December 11, 2026, the test passed with Widevine 4.10.3112.0 and the Store's
packaged Chromium 156.0.8078.79 running in a Linux test namespace. Shaka received
a test license, reported usable keys and decoded 87 frames. Beem-Net captured a
visible 640 × 272 picture. Netflix and playback on the actual iDrive 7 head unit
still require verification.

`node test/chromium_drm_smoke.js` verifies local EME diagnostics and HTML/WebAudio
activity across tabs without a proprietary module or external service. Its
ClearKey check establishes API support, not protected subscription playback.

## Sources and remaining compatibility limits

- [chromium-widevine](https://github.com/proprietary/chromium-widevine) documents
  the Linux x86-64 directory layout. Its standalone script's
  `dl.google.com/widevine-cdm/versions.txt` endpoint returned HTTP 404 on
  December 11, 2026. The official Chrome stable Linux package was available and
  contained a Linux x86-64 Widevine 4.10.3112.0 manifest and library. The
  accompanying license requires a separate agreement with Google for use or
  distribution. This module passed the public playback test above after the
  project owner confirmed the use license.
- The [EndeavourOS discussion](https://forum.endeavouros.com/t/netflix-in-chromium-endeavoros/1109)
  describes installing the CDM for desktop Chromium from the Arch User
  Repository. [QtWebFlix](https://github.com/gort818/qtwebflix) uses Qt WebEngine
  with a separately installed CDM. On iDrive 7, the Beem-Net configuration
  above supplies the CDM to the app's packaged Chromium for EME playback.
- [Google Widevine overview](https://developers.google.com/widevine/drm/overview)
  lists Chromium and Linux Chrome among supported platforms and directs device
  integration/provisioning questions to Google.
- [Chromium CDM registration](https://chromium.googlesource.com/chromium/src/+/main/chrome/common/media/cdm_registration.cc)
  describes Linux pre-zygote loading, bundled/component selection and manifest
  validation. These upstream paths can depend on build flags; the installed
  engine must still pass the actual capability check.
- [Chromium Linux hint implementation](https://chromium.googlesource.com/chromium/src/+/main/chrome/common/media/component_widevine_cdm_hint_file_linux.cc)
  defines the `Path` hint. This integration uses that mechanism rather than
  Electron-specific command-line switches.
- [Shaka DRM configuration](https://shaka-project.github.io/shaka-player/docs/api/tutorial-drm-config.html)
  explains license server configuration and failures when a requested security
  level exceeds the browser's capabilities.

A service may reject the device, browser build, capture path, security level or
license request even after the CDM is recognized. Software CDM registration
adds no hardware-backed DRM or device certification. Provider compatibility and
real MGU playback still require separate, authorized testing.
