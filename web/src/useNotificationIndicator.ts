import {useEffect, useRef, useState} from 'react';
import {ApiError, type createApi} from './api';

const interval = 30_000;

export function useNotificationIndicator(api:ReturnType<typeof createApi>, scope:string, revision:number) {
  const [snapshot,setSnapshot] = useState<{scope:string;unread:boolean}>();
  const delayedUntil = useRef(0);

  useEffect(() => {
    if (!scope) {
      setSnapshot(undefined);
      return;
    }
    let active = true;
    let pending = false;
    let timer: number | undefined;
    let nextRead = 0;

    const schedule = () => {
      window.clearTimeout(timer);
      if (!active || pending || document.hidden) return;
      const delay = Math.max(nextRead, delayedUntil.current) - Date.now();
      timer = window.setTimeout(check, Math.max(0, delay));
    };

    async function check() {
      if (!active || document.hidden || pending) return;
      pending = true;
      try {
        const value = await api<{hasUnread:boolean}>('/api/notifications/indicator');
        if (active) setSnapshot({scope, unread:value.hasUnread});
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 429) {
          delayedUntil.current = Math.max(delayedUntil.current,Date.now() + (failure.retryAfter ?? 30) * 1000);
        } else if (active && failure instanceof ApiError && (failure.status === 401 || failure.status === 403)) {
          setSnapshot(undefined);
        }
      } finally {
        pending = false;
        nextRead = Date.now() + interval;
        schedule();
      }
    }

    document.addEventListener('visibilitychange',schedule);
    schedule();
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',schedule);
    };
  },[api,scope,revision]);

  return snapshot?.scope === scope && snapshot.unread;
}
