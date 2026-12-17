import { useEffect, useState } from 'react';
import { inputClass } from '../lib/useAction.js';
import { PUSH_TO_TALK_CODE, type VoiceController } from '../lib/voice/useVoice.js';

function useMediaDevices(enabled: boolean) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    if (!enabled || !media?.enumerateDevices) return;
    let cancelled = false;
    const refresh = () =>
      void media.enumerateDevices().then(
        (list) => !cancelled && setDevices(list.filter((d) => d.deviceId !== '')),
        () => undefined,
      );
    refresh();
    media.addEventListener?.('devicechange', refresh);
    return () => {
      cancelled = true;
      media.removeEventListener?.('devicechange', refresh);
    };
  }, [enabled]);
  return {
    inputs: devices.filter((d) => d.kind === 'audioinput'),
    outputs: devices.filter((d) => d.kind === 'audiooutput'),
    cameras: devices.filter((d) => d.kind === 'videoinput'),
  };
}

function DeviceSelect({
  label,
  fallback,
  devices,
  value,
  onChange,
}: {
  label: string;
  fallback: string;
  devices: MediaDeviceInfo[];
  value: string | undefined;
  onChange: (deviceId: string | undefined) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm text-slate-300">
      {label}
      <select
        className={inputClass}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || undefined)}
      >
        <option value="">Default {fallback}</option>
        {devices.map((d) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || label}
          </option>
        ))}
      </select>
    </label>
  );
}

export interface VoiceSettingsProps {
  controller: VoiceController;
  /** The server and the storyteller allow camera video. */
  videoAllowed: boolean;
}

/** Talk mode and microphone, speaker and camera selection. */
export function VoiceSettings({ controller, videoAllowed }: VoiceSettingsProps) {
  const client = controller.state;
  const connected = client.status === 'connected';
  const { inputs, outputs, cameras } = useMediaDevices(connected);
  const showCamera = videoAllowed && client.videoSupported;

  if (!connected) {
    return (
      <p className="text-sm text-slate-400">Connect to voice chat to change these settings.</p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm text-slate-300">Talk mode</legend>
        <label className="flex items-center gap-2 text-sm text-slate-200">
          <input
            type="radio"
            name="talk-mode"
            checked={client.mode === 'push'}
            onChange={() => controller.setMode('push')}
          />
          Push to talk (hold {PUSH_TO_TALK_CODE.replace('Key', '')})
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-200">
          <input
            type="radio"
            name="talk-mode"
            checked={client.mode === 'open'}
            onChange={() => controller.setMode('open')}
          />
          Always on
        </label>
      </fieldset>
      {client.micAvailable ? (
        <DeviceSelect
          label="Microphone"
          fallback="microphone"
          devices={inputs}
          value={client.inputDeviceId}
          onChange={controller.setInputDevice}
        />
      ) : (
        <p className="text-sm text-slate-400">No microphone access: you can only listen.</p>
      )}
      {outputs.length > 0 && (
        <DeviceSelect
          label="Speaker"
          fallback="speaker"
          devices={outputs}
          value={client.outputDeviceId}
          onChange={controller.setOutputDevice}
        />
      )}
      {showCamera && (
        <DeviceSelect
          label="Camera"
          fallback="camera"
          devices={cameras}
          value={client.cameraDeviceId}
          onChange={controller.setCameraDevice}
        />
      )}
    </div>
  );
}
