import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ObjectName, Summary } from '../../src/app/types.ts';

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Loads data, and loads it again when a dependency changes. It ignores an answer that is too late. */
export function useLoad<T>(load: () => Promise<T>, dependencies: unknown[]) {
    const [state, setState] = useState<{ data: T | null; error: string | null; isLoading: boolean }>({ data: null, error: null, isLoading: true });
    const latest = useRef(0);
    const reload = useCallback(async () => {
        const turn = ++latest.current;
        setState((before) => ({ ...before, isLoading: true }));
        try {
            const data = await load();
            if (turn === latest.current) {
                setState({ data, error: null, isLoading: false });
            }
        } catch (error) {
            if (turn === latest.current) {
                setState((before) => ({ ...before, error: messageOf(error), isLoading: false }));
            }
        }
        // The caller lists the dependencies.
    }, dependencies);
    useEffect(() => { void reload(); }, [reload]);
    return { ...state, reload };
}

/** Runs one action at a time, and keeps its error. */
export function useAction() {
    const [isBusy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const run = useCallback(async (work: () => Promise<void>) => {
        setBusy(true);
        setError(null);
        try {
            await work();
        } catch (problem) {
            setError(messageOf(problem));
        } finally {
            setBusy(false);
        }
    }, []);
    return { isBusy, error, run, clearError: () => setError(null) };
}

/** Returns the value after the user stops typing. */
export function useSettled<T>(value: T, ms = 250): T {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        const timer = setTimeout(() => setSettled(value), ms);
        return () => clearTimeout(timer);
    }, [value, ms]);
    return settled;
}

export interface Route {
    path: string[];
    search: URLSearchParams;
}

function readRoute(): Route {
    const [path = '', search = ''] = location.hash.replace(/^#\/?/, '').split('?');
    return { path: path.split('/').filter(Boolean).map(decodeURIComponent), search: new URLSearchParams(search) };
}

/** The part after # in the address holds the page and its filters, so the Back button works. */
export function useRoute(): Route {
    const [route, setRoute] = useState(readRoute);
    useEffect(() => {
        const update = () => setRoute(readRoute());
        window.addEventListener('hashchange', update);
        return () => window.removeEventListener('hashchange', update);
    }, []);
    return route;
}

type Filters = Record<string, string | number | boolean | null | undefined>;

export function linkTo(path: string, filters: Filters = {}): string {
    const search = new URLSearchParams();
    Object.entries(filters).forEach(([name, value]) => {
        if (value !== null && value !== undefined && value !== '' && value !== false) {
            search.set(name, String(value));
        }
    });
    return `#/${path}${search.size > 0 ? `?${search}` : ''}`;
}

export function goTo(path: string, filters: Filters = {}, isReplacing = false): void {
    if (isReplacing) {
        location.replace(linkTo(path, filters));
    } else {
        location.hash = linkTo(path, filters);
    }
}

export const SummaryContext = createContext<{ summary: Summary; reload: () => Promise<void> } | null>(null);

export function useSummary() {
    return useContext(SummaryContext)!;
}

const OBJECT_NAMES: Record<ObjectName, string> = { Account: 'account', Contact: 'contact', Lead: 'lead' };
export const nameOfObject = (objectName: ObjectName) => OBJECT_NAMES[objectName];
export const toObjectName = (text: string | undefined): ObjectName => (text === 'Contact' || text === 'Lead' ? text : 'Account');

/** Gives a file to the user. It goes to the download folder of the browser. */
export function saveFile(name: string, text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `${name}-${new Date().toISOString().slice(0, 10)}.csv` }).click();
    URL.revokeObjectURL(url);
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

export function ageOf(time: string): string {
    const minutes = Math.floor((Date.now() - Date.parse(time)) / 60_000);
    if (minutes < 1) {
        return 'just now';
    }
    if (minutes < 60) {
        return `${plural(minutes, 'minute')} ago`;
    }
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
        return `${plural(hours, 'hour')} ago`;
    }
    const days = Math.floor(hours / 24);
    return days < 60 ? `${plural(days, 'day')} ago` : new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short' });
}

export const dateOf = (time: string) => new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
export const timeOf = (time: string) => new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const money = (value: number) => `$${value.toFixed(value < 1 ? 3 : 2)}`;
