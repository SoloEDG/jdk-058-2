import { useState } from 'react';
import { RovView } from './RovView';
import { BeaconWorkspace } from '../features/beacon/ui/BeaconWorkspace';

export function Workspace() {
  const [view, setView] = useState<'rov' | 'beacon'>('rov');
  return view === 'rov'
    ? <RovView onOpenBeacon={() => setView('beacon')} />
    : <BeaconWorkspace onBack={() => setView('rov')} />;
}
