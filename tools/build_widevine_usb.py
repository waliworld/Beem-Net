#!/usr/bin/env python3
"""Build an offline MGU Store USB ZIP from a locally licensed Linux x64 CDM."""

import argparse
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile
from widevine import read_widevine

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'release'))
from build import tool

PACKAGE = 'beem-net-widevine'
MIN_RUNTIME = '1.2.6'
USB_FOLDER = 'mgu-repo/' + PACKAGE


def build_usb(directory, output, version):
    cdm_version, files = read_widevine(directory)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        work = Path(temporary)
        stage = work / 'stage'
        payload = stage / 'files' / 'WidevineCdm'
        for name, data in files.items():
            file = payload / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
            file.chmod(0o644)
        metadata = {
            'id': PACKAGE, 'kind': 'tool', 'version': version, 'title': 'Beem-Net Widevine (private USB)',
            'mguHmi': ['ID7', 'ID8'], 'requires': {'mgu-browser': MIN_RUNTIME},
        }
        entry = tool(stage, metadata, work)
        entry['mguHmi'] = metadata['mguHmi']
        name = entry['artifact']['name']
        entry['artifact']['url'] = name
        catalog = json.dumps({'schema': 2, 'components': [entry]}, indent=2) + '\n'
        archive = work / 'usb.zip'
        with zipfile.ZipFile(archive, 'w') as usb:
            usb.write(work / name, f'{USB_FOLDER}/{name}')
            usb.writestr(f'{USB_FOLDER}/catalog.json', catalog)
        os.chmod(archive, 0o600)
        os.replace(archive, output)
    return cdm_version


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path, help='Original WidevineCdm directory')
    parser.add_argument('--out', type=Path, required=True, help='Private USB ZIP output')
    parser.add_argument('--package-version', default='1.0.0', help='MGU Store package version, independent of the CDM version')
    args = parser.parse_args()
    if not re.fullmatch(r'[0-9]{1,6}(\.[0-9]{1,6}){2}', args.package_version):
        parser.error('--package-version must be x.y.z')
    try:
        version = build_usb(args.directory, args.out.absolute(), args.package_version)
    except (OSError, ValueError) as error:
        parser.exit(1, f'{error}\n')
    print(f'Widevine {version} USB ZIP: {args.out}')


if __name__ == '__main__':
    main()
