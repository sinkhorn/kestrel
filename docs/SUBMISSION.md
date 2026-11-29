# Devpost submission: Kestrel

> Paste each section into the matching Devpost field.

## Project name
Kestrel

## Tagline
Find a missing person in thousands of drone photos, when the only link to the cloud is a satellite messenger.

## Platform
Web (Chrome), Gemini Nano via Firebase AI Logic hybrid inference.

## Inspiration
When someone goes missing in the mountains, volunteer search teams fly drones and come back with thousands of photos. A person in those photos is a few dozen pixels: a red blob next to a pine, a pair of legs in long grass. Today volunteers scan them by eye for hours, while the subject's chance of survival falls with every hour.

Cloud AI could look at all of them, except that search teams work where there is no signal. At base camp the link is a satellite device moving a few kilobits per second. One drone flight is ~15 MB of photos: **14 hours** over Iridium. The cloud model can't see the photos, and Gemini Nano on the laptop can see them but is small. That is a hybrid problem, and nothing else in the toolbox solves it.

## What it does
Kestrel is a field console for aerial search. It splits the work by **bandwidth**:

1. **Pixel screen (free, instant).** Every tile of every frame is scored for colour anomaly (the classic RX detector used in aerial search) plus closeness to the missing person's clothing colours from the missing-person report. On the demo flight, 768 tiles are screened in ~2 seconds; the most suspicious quarter goes on.
2. **Gemini Nano on the field laptop (`ONLY_ON_DEVICE`).** Nano looks at each suspicious tile at full resolution: is there a person or a human-made object, what colours, where. Pixels never cross the link, and it works with no signal at all. A global queue works the most suspicious tiles of the *whole mission* first, so likely finds surface in the first minute instead of when the sweep reaches that frame.
3. **Nano's second look (`ONLY_ON_DEVICE`).** Every candidate gets a skeptical forced choice: person, rock, log, shadow, bush, animal or litter? On the demo flight this removed 58% of false alarms and lost no one.
4. **"Send words, not pixels" (`PREFER_IN_CLOUD`).** Nano's one-line reports (about 80 bytes each) go over the link instead of images. Gemini in the cloud ranks them against the missing-person report and asks for **the one crop worth the bytes**. Offline, Nano does the ranking itself.
5. **Confirm (`ONLY_IN_CLOUD`).** A ~10 KB crop is sent only if the budget allows. Gemini verifies: person, posture (lying/sitting/standing), does it match the subject.
6. **Dispatch (`PREFER_ON_DEVICE`).** When the operator marks a person FOUND, Nano drafts a 160-character satellite-messenger text for the ground team, with coordinates when the drone wrote GPS into the photos.
7. **Incident command view.** Findings sync as tiny Firestore text documents (about 120 bytes each), only when they change, queued offline until a link exists. No photos are ever stored.

A budget meter shows every byte that left the laptop (decided by the SDK's own `inferenceSource`) and how long it takes on the selected link: no link, satellite messenger (text only), Iridium 2.4 kbps, weak cellular, broadband.

## How we used Firebase AI Logic
One SDK, five routing decisions, each forced by bandwidth:

| Step | Mode | Why |
|---|---|---|
| Inspect a tile | `ONLY_ON_DEVICE` | full-resolution pixels can't cross a 2.4 kbps link |
| Second look | `ONLY_ON_DEVICE` | free, and kills false alarms before they cost bytes |
| Rank reports | `PREFER_IN_CLOUD` | text is cheap; a big model reasons across all reports; Nano does it offline |
| Confirm a crop | `ONLY_IN_CLOUD` | the strongest eye, for the one image the budget buys |
| Draft dispatch | `PREFER_ON_DEVICE` | instant and free; cloud if Nano is missing |
| No Nano in this browser | `ONLY_IN_CLOUD`, metered | the cloud inspects only the few tiles the budget can pay for |

Details:
- **Multimodal on device.** Tiles go to Gemini Nano as images; structured output via `responseConstraint`, and the same JSON Schemas drive the cloud via `responseJsonSchema`.
- **Ground truth for metering.** Every request's `inferenceSource` decides whether its bytes count against the uplink; failed cloud attempts are metered too, because their payload left the laptop.
- **Resilience.** A Remote-Config-driven fallback chain (fast model for per-tile work, stronger model for confirmation) with time budgets; Nano's occasional transient errors are retried.
- **`initializeDeviceModel()`** is triggered by the Begin sweep click, so the first run works without a separate setup step.
- **Firebase**: App Check (reCAPTCHA Enterprise; debug provider on localhost), Anonymous Auth, Cloud Firestore with offline persistence (text-only mission board), Remote Config (tiles per frame, grid, confidence gate, crop size/quality, models, timeouts, default link and budget), Hosting.

## What we learned about small vision models (measured)
- **Evidence first, verdict second.** A bare "is there a person?" made Nano flag 16 of 18 empty tiles. Asking it to list the objects it sees and where, *before* the verdict, at the same recall: 1 of 18.
- **Don't tell a small model what you hope to see.** Putting "red top" in Nano's prompt made it report red tops that weren't there. Kestrel keeps Nano neutral (it reports colours from a fixed list) and matches them to the missing-person report in code.
- **Skepticism is a cheap filter.** A second forced-choice look ("most flags are false alarms; person, rock, log, shadow, bush…?") kept 18/18 found people and removed 58% of false alarms.
- **Confidence scores aren't calibrated.** Thresholding Nano's confidence at 0.9 would have lost two thirds of the people.

## Benchmark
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

## How we built it
React + TypeScript + Vite, Firebase JS SDK 13 (`firebase/ai` hybrid inference), Chrome's Prompt API (Gemini Nano, multimodal) through Firebase AI Logic, Gemini in the cloud. The pixel screen is plain TypeScript over canvas pixels. Unit tests with Vitest. Built with Claude Code.

## Challenges
- Nano's first answers were far too eager on the hard tiles the pixel screen selects (bright rocks, debris). Evidence-first prompting and a skeptical second look fixed most of it; see the numbers above.
- Telling Nano what the subject wears made it hallucinate that clothing. We moved matching into code.
- The first load of Gemini Nano into GPU memory after a browser start takes about a minute; Kestrel triggers it from the first click and shows it in the log.

## What's next
Thermal imagery, live drone video, flight-path planning from the probability map, and Android (same SDK) for searchers in the field.

## How to test
**Live app: https://kestrel-sar.web.app**: free, nothing to install, no sign-up. The demo flight (16 frames from a staged search exercise) loads automatically.

**Any browser (2 minutes):** click **Begin sweep**. Without Gemini Nano, Kestrel screens every tile and inspects only the most suspicious ones in the cloud, metered against the budget. Then **Send words, not pixels**, **Send crop**, **Found**, and open **Command view**.

**Full hybrid (Chrome desktop with Gemini Nano):** enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and `chrome://flags/#optimization-guide-on-device-model` (Enabled BypassPerfRequirement), relaunch, open the app, click **Begin sweep** (first model load can take a minute). Try the **No link** setting: the whole search still runs on the laptop. **Benchmark:** https://kestrel-sar.web.app/#bench.

## Built with
firebase-ai-logic, gemini-nano, gemini, chrome-prompt-api, firebase-app-check, firebase-auth, cloud-firestore, firebase-remote-config, firebase-hosting, react, typescript, vite

## Links
- Live app: https://kestrel-sar.web.app
- Code: https://github.com/sinkhorn/kestrel
- Video: https://youtu.be/aN5gtS0zVmE

## Credits
Demo imagery: HERIDAL dataset (Božić-Štulić, Marušić, Gotovac, IJCV 2019), CC BY 3.0. The people in the frames are volunteers in a staged search exercise.
