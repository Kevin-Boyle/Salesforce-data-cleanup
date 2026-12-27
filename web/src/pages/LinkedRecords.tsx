import { useState } from 'react';
import type { ObjectName, Redirect, Relation } from '../../../src/app/types.ts';
import { masterOf, type MergeModel } from '../../../src/rules/merge.ts';
import { call } from '../api.ts';
import { useLoad } from '../hooks.ts';
import { Loading, Message, RecordPicker } from '../ui.tsx';

const MOST_SHOWN = 200;

/** Shows how many records of each object are linked to the records, and lets the user send some of them to a different record. */
export function LinkedRecords({ objectName, model, relations, error, redirects, setRedirects }: {
    objectName: ObjectName; model: MergeModel; relations: Relation[] | null; error: string | null; redirects: Redirect[]; setRedirects: (redirects: Redirect[]) => void;
}) {
    const [open, setOpen] = useState<string | null>(null);
    const [names, setNames] = useState<Record<string, string>>({});
    const master = masterOf(model);
    const problems = relations?.filter((relation) => relation.problem) ?? [];
    const counted = relations?.filter((relation) => !relation.problem) ?? [];
    return (
        <section>
            <h2>Linked records</h2>
            {error && <Message>{error}</Message>}
            {!relations && !error && <Loading text="Counting linked records" />}
            {relations && counted.length === 0 && <p>No records are linked to these records.</p>}
            {counted.length > 0 && (
                <div className="wide">
                    <table className="links">
                        <thead>
                            <tr>
                                <th scope="col">Type</th>
                                {model.records.map((record) => <th key={record.id} scope="col" className="numeric">{record.name}</th>)}
                                <th scope="col">After the merge</th>
                            </tr>
                        </thead>
                        {counted.map((relation) => {
                            const key = `${relation.objectName}.${relation.fieldName}`;
                            const canMove = relation.canRedirect && model.records.some((record, i) => record.id !== master.id && relation.counts[i]! > 0);
                            const sent = redirects.filter((item) => item.objectName === relation.objectName && item.fieldName === relation.fieldName).length;
                            return (
                                <tbody key={key}>
                                    <tr>
                                        <th scope="row">{relation.label}</th>
                                        {relation.counts.map((count, i) => <td key={model.records[i]!.id} className="numeric">{count.toLocaleString()}</td>)}
                                        <td>
                                            {sent > 0 ? `${sent} to other records, the others to ${master.name}` : `All on ${master.name}`}
                                            {canMove && <button type="button" className="link" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>{open === key ? 'Close' : 'Send some to a different record'}</button>}
                                        </td>
                                    </tr>
                                    {open === key && (
                                        <tr>
                                            <td colSpan={model.records.length + 2}>
                                                {model.records.map((record, i) => record.id !== master.id && relation.counts[i]! > 0 && (
                                                    <LinkedList key={record.id} objectName={objectName} parentId={record.id} relation={relation} model={model}
                                                        redirects={redirects} setRedirects={setRedirects} names={names} setNames={setNames} />
                                                ))}
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            );
                        })}
                    </table>
                </div>
            )}
            {problems.length > 0 && (
                <p className="quiet">Salesforce does not let the app count these, so look at them yourself: {problems.map((relation) => relation.label).join(', ')}.</p>
            )}
        </section>
    );
}

function LinkedList({ objectName, parentId, relation, model, redirects, setRedirects, names, setNames }: {
    objectName: ObjectName; parentId: string; relation: Relation; model: MergeModel; redirects: Redirect[]; setRedirects: (redirects: Redirect[]) => void;
    names: Record<string, string>; setNames: (names: Record<string, string>) => void;
}) {
    const { objectName: child, fieldName } = relation;
    const { data, error } = useLoad(() => call('readLinkedRecords', objectName, parentId, child, fieldName), [parentId, child, fieldName]);
    const [picking, setPicking] = useState<string | null>(null);
    const master = masterOf(model);
    const others = (recordId: string) => redirects.filter((item) => !(item.recordId === recordId && item.objectName === child && item.fieldName === fieldName));
    return (
        <div className="linked-list">
            {error && <Message>{error}</Message>}
            {!data && !error && <Loading />}
            <ul>
                {data?.map((record) => {
                    const redirect = redirects.find((item) => item.recordId === record.id && item.fieldName === fieldName && item.objectName === child);
                    return (
                        <li key={record.id}>
                            <span>{record.name}</span>
                            <span>to {redirect ? names[redirect.newParentId] : master.name}</span>
                            {picking === record.id
                                ? <RecordPicker objectName={objectName} exclude={model.records.map((item) => item.id)} label="Find a different record" onPick={(found) => {
                                    setNames({ ...names, [found.id]: found.name });
                                    setRedirects([...others(record.id), { objectName: child, fieldName, recordId: record.id, newParentId: found.id }]);
                                    setPicking(null);
                                }} />
                                : <button type="button" className="link" onClick={() => setPicking(record.id)}>Change</button>}
                            {redirect && <button type="button" className="link" onClick={() => setRedirects(others(record.id))}>Undo</button>}
                        </li>
                    );
                })}
            </ul>
            {data?.length === MOST_SHOWN && <p className="quiet">The list shows the first {MOST_SHOWN} records. The others move to {master.name}.</p>}
        </div>
    );
}
