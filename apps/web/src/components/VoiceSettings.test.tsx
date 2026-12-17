import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { voiceController } from '../test/fixtures.js';
import { VoiceSettings } from './VoiceSettings.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const device = (kind: MediaDeviceKind, deviceId: string, label: string) =>
  ({ kind, deviceId, label, groupId: '' }) as MediaDeviceInfo;

function stubDevices(devices: MediaDeviceInfo[]) {
  vi.stubGlobal('navigator', {
    mediaDevices: {
      enumerateDevices: () => Promise.resolve(devices),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
}

describe('VoiceSettings', () => {
  it('asks to connect first', () => {
    render(<VoiceSettings controller={voiceController()} videoAllowed />);
    expect(screen.getByText(/Connect to voice chat/)).toBeTruthy();
  });

  it('switches the talk mode and picks devices', async () => {
    stubDevices([
      device('audioinput', 'mic-1', 'Headset mic'),
      device('audiooutput', 'out-1', 'Headset'),
      device('videoinput', 'cam-1', 'Webcam'),
    ]);
    const controller = voiceController({ status: 'connected', videoSupported: true });
    render(<VoiceSettings controller={controller} videoAllowed />);
    await act(() => Promise.resolve());

    fireEvent.click(screen.getByLabelText('Always on'));
    expect(controller.setMode).toHaveBeenCalledWith('open');

    fireEvent.change(screen.getByLabelText('Microphone'), { target: { value: 'mic-1' } });
    expect(controller.setInputDevice).toHaveBeenCalledWith('mic-1');
    fireEvent.change(screen.getByLabelText('Speaker'), { target: { value: 'out-1' } });
    expect(controller.setOutputDevice).toHaveBeenCalledWith('out-1');
    fireEvent.change(screen.getByLabelText('Camera'), { target: { value: '' } });
    expect(controller.setCameraDevice).toHaveBeenCalledWith(undefined);
  });

  it('hides the camera when video is not allowed', () => {
    stubDevices([]);
    const controller = voiceController({ status: 'connected', videoSupported: true });
    render(<VoiceSettings controller={controller} videoAllowed={false} />);
    expect(screen.queryByLabelText('Camera')).toBeNull();
    expect(screen.getByLabelText('Push to talk (hold V)')).toHaveProperty('checked', true);
  });
});
