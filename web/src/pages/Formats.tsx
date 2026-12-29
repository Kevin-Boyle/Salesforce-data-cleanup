import { useState } from 'react';
import type { FormatGroup } from '../../../src/app/types.ts';
import { call } from '../api.ts';
import { nameOfObject, plural, useAction, useLoad, useSummary } from '../hooks.ts';
import { Loading, Message, Notes } from '../ui.tsx';

/** Shows the values that people wrote in more than one way, and changes them to one spelling. */
export function Formats() {
    const { summary, reload: reloadSummary } = useSummary();
    const { data, error, reload } = useLoad(() => call('listFormats'), [summary.lastScan]);
    const [result, setResult] = useState<{ text: string; notes: string[] } | null>(null);
    const finish = async (text: string, notes: string[]) => {
        setResult({ text, notes });
        await Promise.all([reload(), reloadSummary()]);
    };
    const sections = new Map<string, FormatGroup[]>();
    data?.forEach((group) => {
        const title = `${group.label} of ${nameOfObject(group.objectName)}s`;
        sections.set(title, [...(sections.get(title) ?? []), group]);
    });
    return (
        <>
            <div className="heading"><h1>Formats</h1></div>
            <p>One value with more than one spelling makes lists and reports incomplete. Select the spelling to keep. The app suggests the one that your org uses most. You can put each change back from the change log.</p>
            {error && <Message>{error}</Message>}
            {result && <Message kind={result.notes.length > 0 ? 'warn' : 'good'}>{result.text}<Notes notes={result.notes.slice(0, 20)} /></Message>}
            {!data && !error && <Loading />}
            {data?.length === 0 && <p className="empty">{summary.lastScan ? 'The app found no value with more than one spelling.' : 'There are no results yet. Start a scan on the Home page.'}</p>}
            {[...sections].map(([title, groups]) => (
                <section key={title}>
                    <h2>{title}</h2>
                    <div className="wide">
                        <table className="list formats">
                            <thead><tr><th scope="col">Value</th><th scope="col">Spellings to change</th><th scope="col">Spelling to keep</th><th><span className="hidden">Actions</span></th></tr></thead>
                            <tbody>{groups.map((group) => <GroupRow key={`${group.code} ${group.spellings.map((item) => item.count).join()}`} group={group} canChange={summary.changesEnabled} onDone={finish} />)}</tbody>
                        </table>
                    </div>
                </section>
            ))}
            {data && data.length > 0 && !summary.changesEnabled && <p><a href="#/setup">Turn on changes in Setup to use this page</a></p>}
        </>
    );
}

function GroupRow({ group, canChange, onDone }: { group: FormatGroup; canChange: boolean; onDone: (text: string, notes: string[]) => Promise<void> }) {
    const [target, setTarget] = useState(group.targets[0]!);
    const [left, setLeft] = useState<Set<string>>(new Set());
    const [changed, setChanged] = useState(0);
    const action = useAction();
    const chosen = group.spellings.filter((item) => item.spelling !== target && !left.has(item.spelling));
    const total = chosen.reduce((sum, item) => sum + item.count, 0);
    const apply = () => action.run(async () => {
        const notes: string[] = [];
        let count = 0;
        let isMore = true;
        while (isMore) {
            // The app changes 200 values in one call.
            const answer = await call('applyFormat', { objectName: group.objectName, fieldName: group.fieldName, code: group.code, from: chosen.map((item) => item.spelling), target });
            count += answer.changed;
            notes.push(...answer.notes);
            setChanged(count);
            isMore = answer.left > 0;
        }
        await onDone(`${plural(count, 'value is', 'values are')} changed to ${target}.`, notes);
    });
    return (
        <tr>
            <th scope="row">{group.name}</th>
            <td>
                {group.spellings.filter((item) => item.spelling !== target).map((item) => (
                    <label key={item.spelling} className="option">
                        <input type="checkbox" checked={!left.has(item.spelling)} disabled={action.isBusy} onChange={(event) => {
                            const next = new Set(left);
                            if (event.target.checked) {
                                next.delete(item.spelling);
                            } else {
                                next.add(item.spelling);
                            }
                            setLeft(next);
                        }} /> {item.spelling} <span className="quiet">{plural(item.count, 'record')}{group.kind === 'phone' && `, for example ${item.example}`}</span>
                    </label>
                ))}
            </td>
            <td>
                {group.targets.length === 1 ? target : (
                    <select aria-label={`Spelling to keep for ${group.name}`} value={target} disabled={action.isBusy} onChange={(event) => setTarget(event.target.value)}>
                        {group.targets.map((item) => {
                            const count = group.spellings.find((spelling) => spelling.spelling === item)?.count ?? 0;
                            return <option key={item} value={item}>{item}{count > 0 ? ` (${count.toLocaleString()} now)` : ''}</option>;
                        })}
                    </select>
                )}
                {action.error && <Message>{action.error}</Message>}
            </td>
            <td className="numeric"><button type="button" disabled={!canChange || total === 0 || action.isBusy} onClick={apply}>{action.isBusy ? `${changed} of ${total} changed…` : `Change ${plural(total, 'record')}`}</button></td>
        </tr>
    );
}
