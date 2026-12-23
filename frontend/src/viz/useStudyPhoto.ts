import { useEffect, useState } from 'react';
import { onStudyPhoto, studyPhoto } from './photo';

/** Whether the maps show the satellite photo; re-renders when it arrives. */
export function useStudyPhoto(): boolean {
  const [has, setHas] = useState(() => !!studyPhoto());
  useEffect(() => { setHas(!!studyPhoto()); return onStudyPhoto(() => setHas(!!studyPhoto())); }, []);
  return has;
}
