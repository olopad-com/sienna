import type { Bridge, Host, Service } from '../shared/api.ts';

declare global {
  interface Window {
    sienna: Bridge;
  }
}

const reach = <T extends object>(side: 'service' | 'host'): T =>
  new Proxy({} as T, {
    get: (_, method: string) => async (...args: unknown[]) => {
      const answer = await window.sienna.call(side, method, $state.snapshot(args));
      if (!answer.ok) throw new Error(answer.error);
      return answer.value;
    },
  });

export const service = reach<Service>('service');
export const host = reach<Host>('host');
export const on: Bridge['on'] = (event, listener) => window.sienna.on(event, listener);
export const fileUrl = (path: string): string => `sienna://file/?path=${encodeURIComponent(path)}`;
