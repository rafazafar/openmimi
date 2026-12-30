# Voice recorder third-party notices

OpenMimi's TypeScript implementations use the following protocol descriptions and interoperability references. Test vectors are synthetic. No vendor SDK, firmware, recording, native USB driver, Opus codec or FFmpeg executable is distributed with these adapters.

## DOWAY protocol

The [FW920 architecture notes](https://github.com/DaedalusApps/daedalus-notetaker/blob/main/ARCHITECTURE.md) describe the packet format. OpenMimi uses an independent implementation. We checked the packet format and transfer behavior on an X Note with firmware `228344`.

## MIT references

| Project | Reference | Copyright |
| --- | --- | --- |
| [Omi](https://github.com/BasedHardware/omi) | `sdks/device/PROTOCOL.md`, Developer API v1 | Copyright (c) 2024 Based Hardware Contributors |
| [pocket-libre](https://github.com/shahcolate/pocket-libre) | 1.3.0, BLE and Wi-Fi downloads | Copyright (c) 2026 Shah Baig |
| [OneMira MCP](https://github.com/onemira-space/onemira-mcp/tree/56aefa84d70a8470c1372790a74c719d68cf7506) | Session tools and file conventions | Copyright (c) 2026 OneMira AI (https://onemira.com) |
| [HiDock Next 2](https://github.com/sgeraldes/hidock-next-2) | `docs/devices/protocol.md` and Jensen list and download command framing for H1E and P1 | Copyright (c) 2025 Sebastian Geraldes |

The following MIT terms apply to each of the above projects.

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Apache License 2.0

[Seeed Studio reSpeaker Clip](https://github.com/Seeed-Studio/reSpeaker_Clip/tree/ea4e9f2ea9bf83c1746853be7e2f9ff00fb04108) documents the length-prefixed Opus stream, BLE service and JSON AT commands. The project uses the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). The reviewed tree had no separate NOTICE file. OpenMimi implements the wire format independently and includes no modified Seeed source files. Anyone redistributing Seeed source or binaries should include the license, retain applicable notices and mark modified files.

## YAML

The local OKF reader uses [yaml](https://github.com/eemeli/yaml) 2.9.1 under the ISC license.

```
Copyright Eemeli Aro <eemeli@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```
