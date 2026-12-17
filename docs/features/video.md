# Video

Status: implemented (post-MVP roadmap item 1).

Optional camera video, using the existing mediasoup voice stack and the same server-side
channel rules: you only see who you could also hear.

## How it works

- The router offers VP8 and H.264 next to Opus when `VIDEO_ENABLED` is on (default). Each
  participant has at most one audio and one video producer
  (`apps/server/src/voice/voice-media.ts`).
- A video consumer exists only between participants in the same channel; at night the
  square is dark between players, like audio. A storyteller **mute** silences the
  microphone only, the camera stays visible (`canSeeInVoice` in `packages/shared`).
- Cameras are **off by default**. The room toolbar toggles the camera; the voice panel has a
  camera picker (remembered). After a voice reconnect the
  camera turns back on; reloading or opening the room in another tab turns it off.
- All video tiles are square (cropped). Seats and the storyteller always show a placeholder of
  the same size when there is no video, so the layout never changes. The town square shows tiles above the seats. The
  storyteller's camera sits in the top left corner, above the identity card. Larger tiles at the
  bottom of the screen show other people without a seat and
  everyone in a private call or storyteller channel.
- Cameras send three simulcast layers (1/4, 1/2 and full resolution, up to 640×360,
  sharing `VIDEO_MAX_BITRATE`). Each client reports the size of its tiles
  (`voice:setVideoTile`); the server forwards the smallest layer that fills the largest tile
  and pauses videos without a visible tile (also in background tabs).
- The storyteller can turn video off for the room ("Allow video", `voice:setVideoAllowed`),
  which stops every camera. Operators disable video server-wide with `VIDEO_ENABLED=false`.

## Capacity

Audio-only voice is light. Video is not: with 20 participants in the town square, each
receiving 19 small-layer streams at ~100 kbit/s, the server sends about 40 Mbit/s and
receives up to 20 × `VIDEO_MAX_BITRATE`. Larger tiles in private calls use higher layers, and
TURN relaying doubles the traffic for relayed players. There is no room-size cap for
video; lower `VIDEO_MAX_BITRATE` or set `VIDEO_ENABLED=false` on small servers (see
[self-hosting.md](../self-hosting.md)).

## Privacy

- Video is opt-in per user and can be turned off by the storyteller or operator.
- No recording.
- Players never receive video from channels they are not in
  (`apps/server/test/integration/voice-video.test.ts`).
