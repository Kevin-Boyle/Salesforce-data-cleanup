import type { Api } from '../../src/app/api.ts';

type Answer<K extends keyof Api> = Awaited<ReturnType<Api[K]>>;

/** Calls a function of the app. Throws an exception with a message that the page can show. */
export async function call<K extends keyof Api>(name: K, ...values: Parameters<Api[K]>): Promise<Answer<K>> {
    let response: Response;
    try {
        response = await fetch(`/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) });
    } catch {
        throw new Error('The app does not answer. Make sure that it still runs in the terminal.');
    }
    const answer = await response.json();
    if (!response.ok) {
        throw new Error(answer.error);
    }
    return answer as Answer<K>;
}
