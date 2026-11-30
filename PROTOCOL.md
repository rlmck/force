# WH-C06 Bluetooth protocol

The Weiheng WH-C06 crane scale (also sold as the MAT Muscle Meter) never accepts a GATT connection. It broadcasts its reading inside the **manufacturer-specific data** of its BLE advertisement packets, and any scanner nearby can read it.

## Sources

The parser was ported from these two implementations. It was not guessed.

| Source | File | What it gives |
|---|---|---|
| Stevie-Ray/hangtime-grip-connect | [`packages/core/src/models/device/wh-c06.model.ts`](https://github.com/Stevie-Ray/hangtime-grip-connect/blob/main/packages/core/src/models/device/wh-c06.model.ts) | Company ID `0x0100`, weight offset 10, big-endian uint16, ÷100, the `requestDevice` + `watchAdvertisements()` approach, and the `optionalManufacturerData` requirement |
| sebws/Crane | [`ScaleWatcher.java`](https://github.com/sebws/Crane/blob/HEAD/ScaleWatcher.java) | The same offsets from the vendor's Android SDK, plus the status byte at offset 14 (stable flag and unit code), unit codes, and the 0.01 kg resolution |

(The hangtime-grip-connect *web* package now reuses the core model, so the `core` file above is the canonical one.)

## Payload layout

Web Bluetooth (`BluetoothAdvertisingEvent.manufacturerData.get(0x0100)`) and Android (`ScanRecord.getManufacturerSpecificData(256)`) both return the payload **with the 2-byte company ID already stripped**. Offsets below are into that payload.

| Field | Value |
|---|---|
| Company identifier | `0x0100` (256). The Bluetooth SIG assigns it to TomTom; Weiheng reuses it. |
| Bytes 0–9 | Not used for weight. Crane reads a device ID from the raw scan record near here. |
| **Bytes 10–11** | **Weight, unsigned 16-bit big-endian**: `(b[10] << 8) \| b[11]` |
| Scaling | `raw / 100` gives the display value (0.01 resolution). Crane comments it as "unit 0.01 kg". |
| **Byte 14, high nibble** | Stable flag: `(b[14] & 0xF0) >> 4`. Crane reads it; hangtime has it commented out. |
| **Byte 14, low nibble** | Unit code: `b[14] & 0x0F`. 1 = kg, 2 = lb, 3 = st, 4 = jin (斤, 0.5 kg). |
| Sign | **Unsigned.** Neither source handles negative values. The scale reports 0 rather than a negative number, so anything below zero comes from software tare. |

Force converts lb (×0.45359237) and jin (×0.5) to kg when the unit nibble says so. The `st` code is treated as stones (×6.35029318), which is unverified. If the payload is shorter than 15 bytes, the weight is still read and the stable/unit fields are left out.

`site/js/core.js` → `parseWHC06()` is the implementation. Unit tests are in `test/core.test.mjs`.

## Reading it from Chrome

1. `navigator.bluetooth.requestDevice({ filters: [{ manufacturerData: [{ companyIdentifier: 0x0100 }] }], optionalManufacturerData: [0x0100] })`. Chrome only exposes manufacturer data for company IDs listed in `optionalManufacturerData`. There is also a "Pick from all devices" fallback that uses `acceptAllDevices`.
2. `device.addEventListener('advertisementreceived', …)` then `device.watchAdvertisements()`. This needs `chrome://flags/#enable-experimental-web-platform-features` on both desktop and Android.
3. If `watchAdvertisements` is missing but `navigator.bluetooth.requestLEScan` exists, Force uses that instead with the same filter.
4. Every event is timestamped with `performance.now()` on arrival.

**There is no connection, so "disconnected" just means adverts stopped arriving.** Force shows a stale indicator after 1 s and escalates it after 3 s. After 4 s of silence it quietly re-calls `watchAdvertisements()`, at most once every 8 s. It never stops a running test because of a gap.

## To verify with the real scale (unknown until measured)

- Advert rate and jitter. Expected to be somewhere around 5–10 Hz. Check Settings → Debug.
- Whether identical consecutive adverts are repeats. Debug shows "Packets / repeats".
- Whether the stable flag and unit nibble behave as described.
- Whether the displayed value is filtered or lagged inside the scale.
- Auto-sleep timeout, and whether the scale keeps advertising while asleep.
