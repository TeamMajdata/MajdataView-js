import { createContext, useContext, type ComponentType } from 'react';
import labels from './labels.json';

export type MajViewLabel = keyof typeof labels;

export interface SpeedMenuProps {
  options: string[];
  value: number;
  onChange: (index: number) => void;
  label: string;
  disabled: boolean;
}

export interface MajViewHostOptions {
  translate?: (key: MajViewLabel) => string;
  SpeedMenu?: ComponentType<SpeedMenuProps>;
  log?: (area: string, message: string, data?: unknown) => void;
  error?: (area: string, message: string, error?: unknown, data?: unknown) => void;
}

/** 宿主按需替换翻译、倍速菜单和日志。没有 Provider 时使用中文和原生选择框。 */
export const MajViewHost = createContext<MajViewHostOptions>({});

export function useLabels() {
  const { translate } = useContext(MajViewHost);
  return translate ?? defaultLabel;
}

function defaultLabel(key: MajViewLabel) {
  return labels[key];
}
