import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Users,
  Video,
  VideoOff,
  type LucideProps,
} from 'lucide-react';

const props: LucideProps = { size: 20, 'aria-hidden': true };

export function MicIcon({ muted = false }: { muted?: boolean }) {
  return muted ? <MicOff {...props} /> : <Mic {...props} />;
}

export function UsersIcon() {
  return <Users {...props} />;
}

export function SetupIcon() {
  return <SlidersHorizontal {...props} />;
}

export function ScriptIcon() {
  return <ScrollText {...props} />;
}

export function SettingsIcon() {
  return <Settings {...props} />;
}

export function HeadphonesIcon({ off = false }: { off?: boolean }) {
  return off ? <HeadphoneOff {...props} /> : <Headphones {...props} />;
}

export function CameraIcon({ off = false }: { off?: boolean }) {
  return off ? <VideoOff {...props} /> : <Video {...props} />;
}
