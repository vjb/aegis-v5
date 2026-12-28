import { useCallback, useEffect, useState } from 'react';

type Result<T> = { request: string; data?: T; error?: string };

/**
 * Reads a JSON route, again after `reload()`, when `version` changes and every `everyMs`. After a
 * failure `error` is set and `data` keeps the last good answer, so check `error` before trusting it.
 */
export function useApi<T>(url: string, { version = 0, everyMs }: { version?: number; everyMs?: number } = {}) {
    const [reloads, setReloads] = useState(0);
    const [result, setResult] = useState<Result<T>>({ request: '' });
    const reload = useCallback(() => setReloads((n) => n + 1), []);
    const request = `${url}#${version}.${reloads}`;

    useEffect(() => {
        let current = true;
        fetch(url)
            .then((response) => response.json())
            .then((body) => {
                if (body.error) throw new Error(body.error);
                if (current) setResult({ request, data: body });
            })
            .catch((e) => {
                const error = e instanceof Error ? e.message : 'Unknown error';
                if (current) setResult((last) => ({ request, data: last.data, error }));
            });
        return () => { current = false; };
    }, [url, request]);

    useEffect(() => {
        if (!everyMs) return;
        const timer = setInterval(reload, everyMs);
        return () => clearInterval(timer);
    }, [everyMs, reload]);

    return { data: result.data, error: result.error, loading: result.request !== request, reload };
}
