"""Read the original files from a locally licensed Linux x86-64 Widevine CDM."""

import json
import re

LIBRARY = '_platform_specific/linux_x64/libwidevinecdm.so'
FILES = {'manifest.json': 65536, 'LICENSE': 1024 * 1024, LIBRARY: 128 * 1024 * 1024}


def read_widevine(directory):
    directory = directory.resolve(strict=True)
    files = {}
    for name, limit in FILES.items():
        file = directory / name
        if not file.is_file() or file.resolve() != file:
            raise ValueError(f'Missing or invalid CDM file {name}')
        with file.open('rb') as source:
            data = source.read(limit + 1)
        if not 0 < len(data) <= limit:
            raise ValueError(f'Invalid CDM file size for {name}')
        files[name] = data

    manifest = json.loads(files['manifest.json'])
    version = manifest.get('version') if isinstance(manifest, dict) else None
    if not isinstance(version, str) or not re.fullmatch(r'[0-9]{1,6}(\.[0-9]{1,6}){3}', version):
        raise ValueError('Invalid vendor CDM manifest version')
    if manifest.get('os', 'linux') != 'linux' or manifest.get('arch', 'x64') != 'x64':
        raise ValueError('The vendor manifest must support Linux x86-64')
    for name in ('x-cdm-module-versions', 'x-cdm-interface-versions', 'x-cdm-host-versions'):
        value = manifest.get(name)
        if not isinstance(value, str) or not re.fullmatch(r'[0-9]+(,[0-9]+)*', value):
            raise ValueError(f'Invalid vendor CDM declaration {name}')
    header = files[LIBRARY][:64]
    if (len(header) != 64 or header[:7] != b'\x7fELF\x02\x01\x01'
            or header[16:24] != b'\x03\x00\x3e\x00\x01\x00\x00\x00' or header[52:54] != b'\x40\x00'):
        raise ValueError('The head unit requires a Linux x86-64 shared library')
    return version, files
