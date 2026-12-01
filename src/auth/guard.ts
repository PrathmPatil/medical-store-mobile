import { useCallback, useState } from 'react';
import { AccessDeniedError } from './session';

export function useScreenAccess() {
  const [denied, setDenied] = useState<string | null>(null);

  const guard = useCallback((fn: () => void) => {
    try {
      fn();
    } catch (err) {
      if (err instanceof AccessDeniedError) {
        setDenied(err.message);
        return;
      }
      throw err;
    }
  }, []);

  const caught = useCallback((err: unknown) => {
    if (err instanceof AccessDeniedError) {
      setDenied(err.message);
      return true;
    }
    return false;
  }, []);

  return { denied, guard, caught };
}
