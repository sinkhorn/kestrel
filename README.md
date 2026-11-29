# Kestrel: find a missing person in thousands of drone photos, over a satellite link

**Live app:** https://kestrel-sar.web.app · **Benchmark:** https://kestrel-sar.web.app/#bench · Built for #BuildHybridAI 2026 with **Firebase AI Logic hybrid inference**.

[![Kestrel demo video (2:39): click to watch on YouTube](https://img.youtube.com/vi/aN5gtS0zVmE/maxresdefault.jpg)](https://youtu.be/aN5gtS0zVmE)

▶ **[Watch the 2:39 demo on YouTube](https://youtu.be/aN5gtS0zVmE)** (English subtitles available)

When a hiker goes missing, volunteer search teams fly drones and come back with thousands of photos. A person in them is a few dozen pixels. Today people scan them by eye for hours, while the subject's chance of survival falls with every hour. The teams are in the mountains: **no internet, or a satellite link of a few kilobits per second**. Uploading one flight's photos to a cloud model over Iridium would take most of a day.

Kestrel splits the search by **bandwidth**:

| Stage | Where | Mode | What it does |
|---|---|---|---|
| 1. Pixel screen | browser, deterministic | n/a | Scores every tile of every frame for colour anomaly (RX) + the missing person's clothing colours. Milliseconds. |
| 2. Gemini Nano | **on the field laptop** | `ONLY_ON_DEVICE` | Looks at the suspicious tiles at full resolution. Pixels never cross the link. Works with no signal. |
| 3. Second look | **on the field laptop** | `ONLY_ON_DEVICE` | Forced-choice re-check of each candidate (person / rock / log / shadow / …) to kill false alarms. |
| 4. Words, not pixels | **Gemini in the cloud** (Nano if offline) | `PREFER_IN_CLOUD` | Nano's one-line reports (≈80 bytes each) go up; Gemini ranks them and asks for the one crop worth the bytes. |
| 5. Confirm | **Gemini in the cloud** | `ONLY_IN_CLOUD` | A ~9 KB crop, only when the budget allows. |
| 6. Dispatch | Nano (cloud if needed) | `PREFER_ON_DEVICE` | A 160-character satellite-messenger text for the ground team. |

Every byte that leaves the laptop is metered against a mission budget, using the SDK's `inferenceSource` to decide what actually went to the cloud.

## Why this is a hybrid problem, not a fallback

The cloud model is stronger, but **it cannot see the photos**: the link is too thin. Gemini Nano can see every pixel but is small and makes mistakes. So the device does the looking and the cloud does the judging, and what flows between them is chosen by an explicit byte budget.

## What we measured

Measured on the demo flight: 16 labelled frames from the HERIDAL test set, 22 people, 768 tiles. Gemini Nano in Chrome on a laptop GPU.

| Stage | Tiles left | People still in | False alarms |
|---|---|---|---|
| All tiles | 768 | 22 / 22 | — |
| 1. Pixel screen keeps the top 12 of 48 per frame | 192 (25%) | 19 / 22 | 173 empty tiles |
| 2. Gemini Nano first look | 54 | 18 / 19 | 36 / 173 |
| 3. **+ Nano second look** | **33** | **18 / 19** | **15 / 173** |

- The operator reviews **33 candidates instead of 768 tiles**; 18 of them are real people.
- Nano's second look removes **58% of false alarms without losing a single person** (rejections: shadows, bushes, rocks).
- Nano's own confidence is not a usable filter: keeping only answers ≥ 0.9 would keep 6 of 19 people.
- What crosses the link: the raw photos are 14.6 MB (**14.2 hours** on Iridium). Kestrel's text reports for a whole sweep are ~2 KB (~7 s); a confirmation crop is ~10 KB (~35 s).

Reproduce: `/#bench` in Chrome with Gemini Nano runs the same pipeline against the labels.

### A finding about prompting a small vision model

On labelled tiles, asking Gemini Nano a bare yes/no ("is there a person?") produced 16 false alarms in 18 empty tiles. Asking it to **list the objects it sees and where, before the verdict**, at the same recall, produced 1 in 18. Putting the subject's description ("red top") into Nano's prompt made it *see* red tops, so Kestrel keeps Nano neutral and matches colours in code.

## Firebase

- **Firebase AI Logic** (`firebase/ai`): hybrid inference with four routing modes chosen per task, multimodal input on device and in the cloud, `responseConstraint` JSON schemas for Nano and `responseJsonSchema` for Gemini, `inferenceSource` for metering, `initializeDeviceModel` from a click, and a Remote-Config-driven cloud fallback chain.
- **App Check** (reCAPTCHA Enterprise; debug provider on localhost). Required by AI Logic.
- **Authentication** (anonymous) for the mission board.
- **Cloud Firestore** with offline persistence: findings sync to incident command as small text documents only when they change; writes queue while the link is down. No photos are stored.
- **Remote Config**: tiles kept per frame, tile grid, Nano confidence gate, crop size and quality, cloud models and timeouts, default link and budget. Command can retune the search between flights without a redeploy.
- **Hosting**.

## Try it

1. Open the live app. The demo flight (16 frames from a staged search exercise) loads.
2. Click **Begin sweep**. With Gemini Nano, every suspicious tile is inspected on your machine; watch candidates appear in the review queue, most promising first.
3. Click **Send words, not pixels**: one-line reports go to Gemini in the cloud, which ranks them and asks for the crop worth the bytes.
4. Mark a candidate **Found** and send the 160-character dispatch.
5. Open **Command view** in another tab to see what incident command sees (text only, live from Firestore).
6. Change the **Uplink** to *No link* or *Sat messenger* and see what Kestrel still does.

No Gemini Nano in your browser? Kestrel still runs the pixel screen and inspects only the few most suspicious tiles in the cloud, metered against the budget.

**Gemini Nano in Chrome:** Chrome desktop 139+, then enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and `chrome://flags/#optimization-guide-on-device-model` (Enabled BypassPerfRequirement), relaunch. The first load into GPU memory after a browser start can take about a minute.

**Your own photos:** *Load drone photos* reads JPEGs on your device (nothing is uploaded). If the photos carry GPS EXIF (DJI and most survey drones do), dispatches include coordinates.

## Run locally

```bash
npm install
cp .env.example .env.local   # Firebase web config + App Check key
npm run dev
npm test
```

## Data and credits

Demo frames: **HERIDAL** dataset, Božić-Štulić, Marušić, Gotovac, *Deep Learning Approach on Aerial Imagery in Supporting Land Search and Rescue Missions*, IJCV 2019. CC BY 3.0. Resized; annotations used for the benchmark. The people in the frames are volunteers in a staged exercise.

Kestrel is an assistive tool for trained searchers. It does not replace a search plan, a search manager, or a human review of the imagery.

## License

Apache 2.0
