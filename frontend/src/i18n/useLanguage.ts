import { useSyncExternalStore } from 'react';
import { language, onLanguage } from './index';

/** The language in use; re-renders when it changes. */
export const useLanguage = () => useSyncExternalStore(onLanguage, language, language);
