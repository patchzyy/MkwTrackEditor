import { createContext, useContext, useState } from 'react';
import { readViewportSetting, saveViewportSetting } from './viewport/viewportSettings';

export const RrFeaturesContext = createContext(false);

export function useRrFeatures() {
  return useContext(RrFeaturesContext);
}

export function useRrPreference() {
  const [enabled, setEnabled] = useState(() => readViewportSetting('rrFeatures', '0') === '1');
  return [enabled, (value: boolean) => {
    setEnabled(value);
    saveViewportSetting('rrFeatures', value ? '1' : '0');
  }] as const;
}
