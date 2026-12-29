import { useEffect, useState } from 'react';
import type { FieldInfo, MergeRequest, ObjectName, Pair } from '../../../src/app/types.ts';
import { changesFor, createModel, masterOf, problemsIn, requestFor, resultFor } from '../../../src/rules/merge.ts';
import { call } from '../api.ts';
import { linkTo, messageOf, nameOfObject, plural, toObjectName, useSummary, type Route } from '../hooks.ts';
import { Loading, Message, Notes, RecordLink } from '../ui.tsx';

/** These values are different in most pairs, and the loss of one of them is not a loss of data. */
const SMALL_FIELDS = ['Name', 'OwnerId'];

interface Item {
    pair: Pair;
    fields: FieldInfo[];
    masterName: string;
    removedName: string;
    masterId: string;
    /** The fields of the surviving record that get a value from the other record. */
    filled: { label: string; value: string }[];
    /** The values that go away, because the surviving record has a different value. */
    lost: { label: string; kept: string; lost: string; isSmall: boolean }[];
    linked: number;
    request: MergeRequest;
    problems: string[];
}
type Done = { status: 'Completed' | 'Check' | 'Failed'; notes: string[] };

/** Prepares the same merge as the merge page, with the suggested record and no choices. */
async function prepare(objectName: ObjectName, pair: Pair): Promise<Item> {
    const other = pair.suggestedId === pair.first.id ? pair.second : pair.first;
    const ids = [pair.suggestedId, other.id];
    const [{ fields, records }, relations] = await Promise.all([call('openRecords', objectName, ids), call('countLinks', objectName, ids)]);
    const model = createModel(fields, records, pair.suggestedId);
    const master = masterOf(model);
    const removed = records.find((record) => record.id === other.id)!;
    const changes = changesFor(model);
    const show = (field: FieldInfo, value: string) => master.names[field.name] !== undefined && master.values[field.name] === value
        ? master.names[field.name]!
        : removed.values[field.name] === value ? (removed.names[field.name] ?? value) : value;
    const lost = fields.filter((field) => field.canEdit && field.type !== 'boolean').flatMap((field) => {
        const now = removed.values[field.name];
        const kept = resultFor(model, field).value;
        return now && now !== kept ? [{ label: field.label, kept: kept ? show(field, kept) : 'Empty', lost: show(field, now), isSmall: SMALL_FIELDS.includes(field.name) || (objectName === 'Account' && field.name === 'Website') }] : [];
    });
    return {
        pair, fields, masterName: master.name, removedName: removed.name, masterId: master.id, lost,
        filled: fields.filter((field) => changes[field.name]).map((field) => ({ label: field.label, value: field.type === 'boolean' ? 'Yes' : show(field, changes[field.name]!) })),
        linked: relations.reduce((sum, relation) => sum + (relation.counts[1] ?? 0), 0),
        request: requestFor(model, objectName, relations, []),
        problems: [...problemsIn(model), ...relations.filter((relation) => relation.problem).map((relation) => `The app could not count ${relation.label}.`)]
    };
}

/** Shows many exact pairs with the result of each merge. The user approves them with one step. */
export function Exact({ route }: { route: Route }) {
    const objectName = toObjectName(route.path[1]);
    const name = nameOfObject(objectName);
    const { summary, reload: reloadSummary } = useSummary();
    const [items, setItems] = useState<Item[] | null>(null);
    const [failures, setFailures] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [total, setTotal] = useState(0);
    const [ready, setReady] = useState(0);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [done, setDone] = useState<Map<string, Done>>(new Map());
    const [step, setStep] = useState<{ position: number; count: number } | null>(null);
    const [stop] = useState({ isAsked: false });

    const load = async (isCurrent: () => boolean = () => true) => {
        setItems(null);
        setError(null);
        setReady(0);
        setDone(new Map());
        try {
            const page = await call('listPairs', { objectName, exactOnly: true });
            const found: Item[] = [];
            const problems: string[] = [];
            for (const pair of page.rows) {
                if (!isCurrent()) {
                    return;
                }
                try {
                    found.push(await prepare(objectName, pair));
                } catch (problem) {
                    problems.push(`${pair.first.name}: ${messageOf(problem)}`);
                }
                setReady((count) => count + 1);
            }
            if (isCurrent()) {
                setTotal(page.total);
                setFailures(problems);
                setItems(found);
                setSelected(new Set(found.filter((item) => item.problems.length === 0 && item.lost.every((value) => value.isSmall)).map((item) => item.pair.id)));
            }
        } catch (problem) {
            if (isCurrent()) {
                setError(messageOf(problem));
            }
        }
    };
    useEffect(() => {
        let isHere = true;
        void load(() => isHere);
        return () => {
            isHere = false;
            // The merge in progress continues, but no new merge starts.
            stop.isAsked = true;
        };
    }, []);

    const merge = async () => {
        const chosen = items!.filter((item) => selected.has(item.pair.id) && !done.has(item.pair.id));
        stop.isAsked = false;
        const results = new Map(done);
        for (const [position, item] of chosen.entries()) {
            if (stop.isAsked) {
                break;
            }
            setStep({ position: position + 1, count: chosen.length });
            try {
                const { status, notes } = await call('merge', item.request);
                results.set(item.pair.id, { status, notes });
            } catch (problem) {
                results.set(item.pair.id, { status: 'Failed', notes: [messageOf(problem)] });
            }
            setDone(new Map(results));
        }
        setStep(null);
        await reloadSummary();
    };
    const toggle = (id: string, isOn: boolean) => {
        const next = new Set(selected);
        if (isOn) {
            next.add(id);
        } else {
            next.delete(id);
        }
        setSelected(next);
    };
    const count = (status: Done['status']) => [...done.values()].filter((item) => item.status === status).length;
    const waiting = items?.filter((item) => selected.has(item.pair.id) && !done.has(item.pair.id)).length ?? 0;
    return (
        <>
            <div className="heading">
                <h1>Exact matches: {name}s</h1>
                <a href={linkTo(`duplicates/${objectName}`)}>Back to duplicates</a>
            </div>
            <p>
                {objectName === 'Account' ? 'These accounts have the same name and the same website domain.' : `These ${name}s have the same name, the same email and the same ${objectName === 'Contact' ? 'account' : 'company'}.`}
                {' '}No other open pair has these records. The app keeps the record with more data, and fills its empty fields from the other record. Each merge has its own entry in the change log, so you can put back one of them.
            </p>
            {error && <Message>{error} <button type="button" onClick={() => void load()}>Load again</button></Message>}
            {failures.length > 0 && <Message kind="warn">The app could not prepare these pairs:<Notes notes={failures} /></Message>}
            {!items && !error && <Loading text={`Preparing the merges${ready > 0 ? `: ${ready} done` : ''}`} />}
            {items?.length === 0 && <p className="empty">There are no exact matches to approve.</p>}
            {done.size > 0 && !step && (
                <Message kind={count('Failed') + count('Check') > 0 ? 'warn' : 'good'}>
                    {plural(count('Completed') + count('Check'), 'merge is done', 'merges are done')}{count('Failed') > 0 && `, and ${count('Failed')} did not happen`}.
                    {total > (items?.length ?? 0) && <> <button type="button" onClick={() => void load()}>Load the next pairs</button></>}
                </Message>
            )}
            {items && items.length > 0 && (
                <div className="wide">
                    <table className="list exact">
                        <thead>
                            <tr><th><span className="hidden">Merge</span></th><th scope="col">Keep</th><th scope="col">Remove</th><th scope="col">Added to the record</th><th scope="col">Values that go away</th></tr>
                        </thead>
                        <tbody>
                            {items.map((item) => {
                                const result = done.get(item.pair.id);
                                return (
                                    <tr key={item.pair.id} className={selected.has(item.pair.id) ? 'is-selected' : undefined}>
                                        <td>
                                            {result
                                                ? <span className={`status-${result.status.toLowerCase()}`}>{result.status === 'Failed' ? 'Not merged' : result.status === 'Check' ? 'Merged, look at it' : 'Merged'}</span>
                                                : <input type="checkbox" aria-label={`Merge ${item.removedName} into ${item.masterName}`} checked={selected.has(item.pair.id)} disabled={item.problems.length > 0 || step !== null} onChange={(event) => toggle(item.pair.id, event.target.checked)} />}
                                        </td>
                                        <td><RecordLink id={item.masterId} name={item.masterName} /><div className="quiet">{item.pair.suggestedReason}</div>{!result && <a className="quiet" href={linkTo(`merge/${objectName}/${item.request.masterId},${item.request.removeIds[0]}`)}>Compare all fields</a>}</td>
                                        <td>{item.removedName}<div className="quiet">{plural(item.linked, 'linked record')} will move</div></td>
                                        <td>{item.filled.length === 0 ? <span className="quiet">Nothing</span> : <ul>{item.filled.map((value) => <li key={value.label}>{value.label}: {value.value}</li>)}</ul>}</td>
                                        <td>
                                            {item.lost.length === 0 ? <span className="quiet">None</span> : <ul>{item.lost.map((value) => <li key={value.label} className={value.isSmall ? 'quiet' : undefined}>{value.label}: {value.lost} (keeps {value.kept})</li>)}</ul>}
                                            <Notes notes={[...item.problems, ...(result?.notes ?? [])]} />
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {items && items.length > 0 && (waiting > 0 || step) && (
                <div className="merge-bar">
                    <p>
                        {step ? <strong role="status">Merging {step.position} of {step.count}…</strong> : <strong>{plural(waiting, 'pair')} selected</strong>}
                        {!step && total > items.length && ` The list has the first ${items.length} of ${total}.`}
                        {!step && ` A pair that loses a value other than the ${objectName === 'Account' ? 'name, website or owner' : 'name or owner'} starts without a check mark.`}
                    </p>
                    {!summary.changesEnabled && <a href="#/setup">Turn on changes in Setup to merge</a>}
                    {step
                        ? <button type="button" onClick={() => { stop.isAsked = true; }}>Stop after this merge</button>
                        : <button type="button" className="primary" disabled={!summary.changesEnabled} onClick={() => void merge()}>Merge {plural(waiting, 'pair')}</button>}
                </div>
            )}
        </>
    );
}
