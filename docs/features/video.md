# Video

Status: future feature (post-MVP roadmap item 1).

Optional camera video, using the existing mediasoup voice stack and the same server-side
channel rules: you only see who you could also hear.

## Current state

- Voice is audio only: the mediasoup router is created with an Opus codec only, and each
  participant has at most one (audio) producer (`apps/server/src/voice/voice-media.ts`).
- Channels (town square, whisper, storyteller 1:1), night muting and storyteller moves are
  pure rules in `apps/server/src/voice/voice-channels.ts`; the media server creates
  consumers only between participants allowed to hear each other.
- One send and one receive WebRTC transport per client; TURN via coturn.

## Planned

- [ ] Add video codecs (VP8, optionally H.264 for Safari/mobile hardware encoding) to the
      router; allow one video producer per participant next to the audio producer
- [ ] Apply channel rules to video: a video consumer exists only where the audio consumer
      would (same channel, not night-muted). Night: no video between players
- [ ] Camera toggle, camera picker and preview; camera **off by default**
- [ ] Video on seat tokens in the town square (small tiles), larger tiles inside whisper
      and storyteller channels
- [ ] Simulcast (e.g. 3 layers); the server picks the layer per consumer from the tile size
      the client reports, and pauses consumers of tiles that are not visible
- [ ] Storyteller/operator controls: disable video for a room; operator env to disable it
      server-wide (`VIDEO_ENABLED`) or cap the bitrate
- [ ] Reconnect / tab takeover keep working with two producers
- [ ] Optional: screen sharing (e.g. storyteller shares a reference document), same
      channel rules

## Capacity

Audio-only voice is light. Video is not: with 20 participants in the town square, each
receiving 19 low-layer streams at ~150 kbit/s, the server sends about 57 Mbit/s. That is
before higher layers in whispers and TURN relaying. Self-hosting docs need updated
bandwidth/CPU requirements, and video should degrade gracefully (lower layers, audio-only
fallback) under load.

## Privacy

- Video is opt-in per user and can be turned off by the storyteller or operator.
- No recording.
- Players must never receive video from channels they are not in (same leak tests as
  voice).

## Open questions

- Show video in the town square at all, or only in whispers and storyteller channels?
- Is a max room size with video (e.g. 12) needed, or rely on simulcast?
