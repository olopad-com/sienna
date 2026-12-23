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
/** The date keeps a picture that was made again from showing its old self. */
export const fileUrl = (path: string, modified?: number): string => `sienna://file/?path=${encodeURIComponent(path)}${modified ? `&at=${Math.round(modified)}` : ''}`;
